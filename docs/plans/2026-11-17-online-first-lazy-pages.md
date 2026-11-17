# Online-first client with lazy pages and linked-page prefetch

> **For agentic workers:** living plan. Executed autonomously in one session (Paseo agent `581939b5`, worktree `online-first-lazy-pages`, branched off `m3e-fork` @ `a178008d`). Decisions taken without Jack are recorded in §6 with their reasoning so they can be reversed cheaply. Follow the `coding-preferences` skill for code.

**Goal:** opening the SilverBullet client no longer syncs the whole space to the device. Pages load on demand; the open page prefetches the pages it links to so following a link is instant. Full-space sync ("offline mode") becomes an explicit, per-client opt-in toggle, default OFF.

**Jack's words:** "I do not like the burden it places on loading the apps."

**Tech stack:** service-worker sync engine (`client/service_worker/*`, `client/spaces/sync.ts`), Preact/CodeMirror client, vitest (node env), Playwright (`e2e/flows/**`).

---

## 1. What exists today (verified 2026-11-17, read from code)

* `client/service_worker.ts` builds one `SyncEngine` (`client/service_worker/sync_engine.ts`) per space: a local replica (`DataStoreSpacePrimitives` on IndexedDB `sb_files_*`) synced against the server (`HttpSpacePrimitives`). `run()` does a full cycle (`SpaceSync.syncFiles`) every 20s (60s when realtime is healthy) and drains a `DirtyQueue` of single-file syncs in between.
* `SpaceSync.syncFiles` already supports **partial sync**: any path for which `isSyncCandidate(path)` is false is tracked as *metadata only* in `snapshot.nonSyncedFiles` (that is how [[Document]]s are "fetched on demand" today). If a path that has a local copy stops being a candidate, `syncFile` first pushes any unpushed local edit (the "changed on primary" / "changed on both ends" branches come before the drop branch) and only then deletes the local copy ("File present locally, but no longer synced"). This is the load-bearing property the whole design reuses.
* `ProxyRouter` (`client/service_worker/proxy_router.ts`) answers `/.fs/*`:
  * `GET /.fs` listing = local files + `nonSyncedFiles` metadata, so the page picker / autocomplete already work over non-local files.
  * `GET /.fs/<path>` = local copy, or a proxied server fetch on a local miss while online (404 offline).
  * `PUT` of a non-candidate = write-through to the server.
  * A `GET` with `X-Get-Meta` + `X-Observing` (the open page's 3s watch, `client/space.ts` `watch()`) emits `observedRequest` → a "probe" file sync of the open page.
* The client-side **object index** (`client/data/object_index.ts`, `plugs/index/*`) is fed by `EventedSpacePrimitives`: each `fetchFileList()` diffs the listing against `$spaceSnapshot` and dispatches `file:changed` for every new/changed file, and the index plug reads that file's body and indexes it. The index does **not** read the SW replica directly; it reads through `/.fs`, so it works the same whether the body comes from the replica or a proxied server fetch.
* Most e2e specs run with `SB_DISABLE_SERVICE_WORKER=1`; only specs using `e2e/fixtures/offline.ts` run the SW (offline, safety/*, collaboration, spaces, app-bar, push-notifications, pwa-update).
* The Tauri desktop app lives in another repo; in this repo "mobile and desktop" means the web/PWA client on both form factors.

## 2. Answering the brief's design questions

### 2.1 What depends on the full local copy? (and ADR 007)

[ADR/007 Core Application Logic on the Client](../ADR/007%20Core%20Application%20Logic%20on%20the%20Client.md) moved indexing, queries, Space Lua and plugs to the client and reduced the server to a file store. **This plan keeps that decision intact**: no server-side index, no server-side query API, no second PlugOS runtime. ADR 007's own "Negative" section names the cost this plan targets ("every client builds and holds its own copy… cold-start indexing cost") and its rejected alternative ("make server mode the only mode") is still rejected — online mode is not a thin client; all logic still runs in the browser.

The thing that actually needs the *whole* space is the **object index**, not the replica:

| Consumer | Needs | Online mode answer |
|---|---|---|
| Page picker, autocomplete, page-exists checks | listing metadata | `/.fs` listing (server metadata via `nonSyncedFiles`) — unchanged, cheap. |
| Backlinks, queries, `query[[...]]`, tags, Space Lua, space styles, CONFIG | index entries for every page | Index stays client-side and complete. It is filled from the listing diff exactly as today; bodies of not-yet-indexed/changed pages are streamed from the server through the proxy **once, in the background, and not persisted** as a replica. A device whose index is current downloads only changed pages per boot. |
| CONFIG.md / Space Lua at boot | CONFIG body + indexed scripts | CONFIG.md is fetched at boot by `cachedFetch` (unchanged) and pinned into the working set; indexed scripts come from the persisted index. |
| Plugs (`*.plug.js`) | local copy for fast worker boot | Always sync candidates in both modes (unchanged rule). |

**Degradation in online mode:** only on a device with an empty/stale index (first boot, cleared storage): queries/backlinks over pages the index has not reached yet are incomplete until the background index fill catches up — the same situation as a fresh install today (and the index is no longer competing with a replica sync for bandwidth). Offline, only working-set pages (recently opened + prefetched, bounded) are readable; others 404 as documents do today. The server's headless-Chrome [[Runtime API]] already holds a full index server-side; exposing it to clients would remove even the cold-index case, but it reopens ADR 007's dual-runtime question and is out of scope (§7).

### 2.2 Caching

The replica itself becomes the bounded cache: in online mode, `isSyncCandidate(path)` is true only for plugs, pinned paths (CONFIG.md, the index page) and paths in a persisted **working set** — an LRU (`path → lastTouched`, cap 250) of pages the user opened or the open page prefetched. Working-set pages stay synced exactly like offline-mode pages (full cycle + realtime + open-file probes, three-way merge, conflict handling), so recently used pages keep working offline. Eviction is just removing the path from the working set; the next full cycle pushes any unpushed edit and then drops the local copy (existing `syncFile` ordering, §1). No new cache store, no second freshness mechanism.

### 2.3 Prefetch

* Client (`client/prefetch.ts`): on `editor:pageLoaded`, after an idle callback, parse the loaded text, extract outgoing wikilinks and local markdown links (`client/lib/outgoing_links.ts`, pure), dedupe, drop the current page, cap at 40, and post `{type: "prefetch-files", paths}` to the SW controller. Skipped when `navigator.connection.saveData` is set, when offline mode is on (everything is already local), or when there is no SW controller.
* Hover / touchstart on a rendered wikilink sends a single-path prefetch (cheap extra).
* SW (`SyncEngine.prefetch`): ignores paths the listing does not know (no 404 storms) and paths already local; touches the rest into the working set and queues them on a **low-priority lane** of `DirtyQueue` (`markPrefetch`, origin `{type: "prefetch"}`) that is drained only when no foreground (local edit / remote event / probe) work is pending, one file at a time. A foreground mark of a queued prefetch path promotes it.

### 2.4 Writes / conflicts

Unchanged machinery. The open page is enrolled into the working set by its observing probe (within one 3s watch tick of opening; enrolment schedules an `any`-origin sync so it is not skipped when realtime is healthy). From then on edits go through the local replica + per-file sync + three-way merge exactly as offline mode. A write to a page that is not (yet) enrolled is a write-through to the server — today's non-candidate path. `syncSingleFile`'s "non-synced, skipping" guard now also requires the path to *still* be a non-candidate, so an enrolled path that is still listed in `nonSyncedFiles` is pulled (the existing "`nonSyncedFiles.has && syncBack && primary absent`" pull branch) instead of skipped.

### 2.5 Toggle UX and migration

* Setting: per client (per browser profile + space base URI), stored in `localStorage` under `silverbullet.<baseURI>.syncMode` = `"offline"`; absent/anything else = online. Read in `boot.ts` into `bootConfig.syncMode` and handed to the SW in the existing `config` message.
* UI: app-bar kebab item **"Offline mode"** (icon `cloud_download` / `cloud`, detail "Sync full space to this device" / "Pages load on demand"), plus command **"Sync: Toggle Offline Mode"** — both mobile and desktop chrome render the kebab. Toggling writes the setting, re-sends `config` to the SW and flashes the outcome. Switching ON: every page becomes a candidate and a full cycle is requested immediately (today's full sync). Switching OFF: a full cycle is requested; it drops local copies outside the working set after pushing pending edits.
* **Migration (decided):** an existing client with a full replica and no stored setting comes up in **online** mode (the new default — Jack asked for it on all his devices). Its first full cycle pushes any unpushed local edits and then drops non-working-set local copies; nothing unsynced is lost because the push branches run before the drop branch. A client that wants the old behaviour flips the toggle once.

## 3. Behaviour: today vs after

| | Today | After (default, online) | After (offline mode ON) |
|---|---|---|---|
| App open, existing device | SW loads snapshot, full cycle pulls all changed bodies into the replica, index re-reads them | Full cycle fetches the listing and syncs only plugs + working set; index reads changed bodies straight from the server | = today |
| App open, new device | Whole space downloaded into IndexedDB + indexed | Listing + plugs; index fill streams bodies in background, nothing persisted but working set | = today |
| Open a page | Local copy | Local if in working set, else proxied server fetch (then enrolled) | Local copy |
| Follow a link | Local copy | Prefetched → local copy | Local copy |
| Offline | Whole space readable | Working set readable (≤250 recent/prefetched pages) | Whole space readable |

## 4. Tasks (TDD where pure)

1. **Mode + candidacy (pure)** — `client/service_worker/sync_mode.ts`: `SyncMode`, `syncModeFrom(stored)`, `isSyncCandidate(path, ctx)`. Tests first.
2. **Working set (pure)** — `client/service_worker/working_set.ts`: immutable `touch`, `evictOverflow(ws, cap, isPinned)`, `toJSON/fromJSON`. Tests first.
3. **DirtyQueue prefetch lane** — `markPrefetch`, foreground-first `take`, promotion; `"prefetch"` origin in `shouldSkip`/`mergeOrigins`. Tests first.
4. **SyncEngine** — mode in `SyncConfig`, working-set persistence (`["$sync","workingSet"]`), `enroll(path)`, `prefetch(paths)`, mode change → `markFullScan`. `SpaceSync.syncSingleFile` guard change (+ test in `sync.test.ts`). Engine tests in `sync_engine.test.ts`.
5. **SW wiring** — `prefetch-files` message; `observedRequest` enrolls (also on a local miss); config carries `syncMode`.
6. **Client** — `bootConfig.syncMode` from localStorage; `client/lib/outgoing_links.ts` (pure, tested); `client/prefetch.ts` (idle, saveData, hover); toggle command + kebab item (`chrome_model.ts` pure item, tested).
7. **e2e** — `e2e/flows/online-first.test.ts` (SW enabled): (a) default boot leaves unvisited, unlinked pages out of the SW replica while the page picker lists them; (b) the open page's linked page lands in the replica, and with the network cut it still opens (served from the prefetched copy); (c) turning offline mode on via the kebab fills the replica with every page, turning it off drops them again. Existing SW specs keep their offline-first semantics by opting into offline mode in `e2e/fixtures/offline.ts`. Replica state is read via `serviceWorker.evaluate` (no fixed waits; `expect.poll`).
8. **Docs** — `docs/Sync.md` (modes, toggle, working set), this plan's §8 log.
9. **Gate** — CI-equivalent: `npm run build`, `npm run check`, `npx biome lint .`, `npm run fmt:check`, `npm test`, `cargo test --workspace --all-features`, `make build-e2e`, `npx playwright test --project=chromium`, `npx playwright test --config=playwright.browser.config.ts`.
10. **Land** — FF `m3e-fork` to the branch tip per git-flow OKF; no push, no deploy.

## 5. Acceptance

* Default client: after boot settles, the SW replica contains only plugs, CONFIG/index page, the open page and its prefetched links (e2e a).
* Linked page opens with network cut (e2e b).
* Offline toggle restores full sync and reverses (e2e c).
* Full gate green.

## 6. Decisions taken autonomously

1. **Reuse the replica as the cache** (working-set candidacy) instead of a new Cache-API store — one freshness/merge mechanism, eviction safety comes free from `syncFile` ordering.
2. **Index stays complete and client-side** (ADR 007 kept); its bodies are streamed, not persisted. Rejected: lazy/visited-only index (silently breaks queries, Space Lua and styles over unvisited pages); server-side index via Runtime API (reopens ADR 007, needs Chromium server-side).
3. **Default online for existing clients too**, replica drained via the existing push-before-drop ordering.
4. **Working-set cap 250, prefetch cap 40 links/page** — small enough to bound IndexedDB and per-open traffic, large enough that a working day's pages stay offline-readable. Constants, easy to tune.
5. **Setting in localStorage per base URI** (same place `enableEncryption` lives), not in CONFIG: it is a property of the device, not the space.
6. **Plugs stay always-synced** in both modes (worker boot timeout on slow links, `isInitialSyncLocalReadCandidate` rationale).

## 7. Out of scope / follow-ups

* Server-side index snapshot (Runtime API or a dedicated endpoint) to skip the cold-device index fill.
* Bounding the index fill itself (e.g. pause on `saveData`).
* Tauri desktop app toggle (other repo; it talks to its own native sync engine).

## 8. Execution log

(appended during execution)
