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

## 8. Cost assessment: fork refactor vs rebuild

Added 2026-11-17 on Jack's scope change ("stop at the plan"). Jack is weighing whether to keep refactoring this fork or rebuild as a small server-rendered app (Gren + Datastar + M3E + SQLite) reading the same SilverBullet space folder. Everything below is measured, with its source named.

**Data sources.**
* Upstream churn: `git log --since=2026-05-17 upstream/main -- <file>` (six months) in this worktree. `m3e-fork` is **471 commits behind** `upstream/main` (fetched 2026-11-17) and **231 ahead** (`git rev-list --count`).
* Subsystem sizes: non-test `.ts` line counts per directory.
* Space usage: [`scripts/audit/space-feature-usage.mjs`](../../scripts/audit/space-feature-usage.mjs) (added with this section; deterministic, re-runnable) plus targeted follow-up counts, run over the SB page cache `~/.claude/cache/sb-pages-cache.json` (generatedAt `2026-11-17T20:47:18Z`, 8,107 pages: 8,051 user pages, 56 under `Library/`). Code fences and inline code are stripped before counting "live" usage, *except* `space-lua` fences, so SB syntax quoted in worklogs and frictions doesn't count as use.
* Rebuild prior art: [`gren-datastar-m3e`](/Users/jack/Documents/code/gren-datastar-m3e/README.md) (48 commits, last 2026-11-17). It already has an SSE codec (`gren-datastar`), a Node transport (`gren-datastar-node`), a typed M3E view slice (`gren-m3e-poc`) and a SQLite backend for grenite (`grenite-data-sqlite`), proven on a todo POC. Its toolchain is pinned through `nix develop`, and this Mac has had no Nix since 2026-11-16, so a Brewfile route would be needed first.

### 8.1 Fork refactor: every subsystem that assumes a full local copy

"Upstream churn" counts commits in six months that an upstream merge has to reconcile against our edits. ADR-007 ("logic on the client, server is a file store") is the architecture all of these sit on.

| Subsystem | Assumes full copy because | Files touched (lines) | Size | Upstream churn (6 mo) | ADR-007 conflict | Status |
|---|---|---|---|---|---|---|
| Sync engine / replica | `isSyncCandidate` = every page | `client/service_worker/sync_engine.ts` (485), `sync_mode.ts`, `working_set.ts` (new), `client/spaces/sync.ts` (1 guard) | M | sync_engine 5, sync.ts 8 | none: keeps the client as the runtime | **WIP done** (`6ab966b3`), unit-tested |
| SW proxy (`/.fs` routing) | serves locally once "full sync confirmed" | `client/service_worker/proxy_router.ts` (551), `client/service_worker.ts` (584) | S | 17 / 12 | none | WIP done |
| Prefetch + toggle UX | n/a (new) | `client/prefetch.ts`, `client/offline_mode.ts`, `client/lib/outgoing_links.ts`, `client/m3e_chrome/*`, `client/boot.ts`, `client/client.ts` | S | client.ts **57**, boot.ts 20, client_system.ts **39** | none | WIP done; e2e not written |
| Object index (queries, backlinks, tags, `query[[…]]`, Space Lua, space styles) | fed by `file:changed` for **every** listed file → reads every body | `client/data/object_index.ts` (954), `client/spaces/evented_space_primitives.ts` (304), `plugs/index/*` (6,270) | **L** to make lazy; **S** to add an `index.ignore` filter | object_index **36**, indexer 15, relation 19, evented 13 | **high** for a lazy or server-side index (ADR-007's rejected alternative "server mode"); none for a filter | not started |
| Page picker / autocomplete / link status | listing metadata only | none (listing = local + `nonSyncedFiles`) | — | — | none | works as-is |
| CONFIG load | `cachedFetch("CONFIG.md")` at boot + indexed scripts | none (CONFIG pinned in the working set) | — | — | none | works as-is |
| Plugs | `.plug.js` local for worker boot | none (always candidates) | — | — | none | works as-is |
| Full-text search (Silversearch, `Library/mrmugame`) | builds its own client index over all bodies | plug lives in the space, not this repo | M (out of tree) | n/a | same as the object index | not started; inherits the index cost |
| MCP (`mcp__silverbullet__*`, knowledge-substrate) | reads the server over HTTP plus its own page cache | none | — | — | none | unaffected by either path |

**What remains after the WIP:** e2e plus the full gate (S), and the index cost (§8.4). The real ongoing cost is not the diff, it's **merge tax**: the hottest files we touch (`client.ts` 57, `client_system.ts` 39, `object_index.ts` 36 upstream commits in six months) are exactly upstream's most active files, and the fork already trails by 471 commits.

### 8.2 Feature-usage audit of the real space

Live usage in **user pages** (fences stripped as above). `Library/` counts are installed libraries (Std, Templates, Silversearch), not Jack's own.

| Shape | Live occurrences | Pages | Where |
|---|---|---|---|
| `[[wikilink]]` | 4,154 | 1,447 | everywhere |
| task checkbox `- [ ]` | 1,004 | 94 | journals, boards |
| `#hashtag` (body) | 157 | 68 | knowledge |
| `${…}` inline Lua, real expressions | ≈ 45 (35 are `homeq.safe(…)`) | 3–5 | `home.md`, boards, dining index. The raw regex count of 789 / 187 pages is mostly shell `${VAR}` in agent logs. |
| `query[[ from p = index.pages(…) … ]]` | 36 | 6 | `home.md` (26), `knowledge/tasks/board.md` (3), `knowledge/home/wiki/board.md`, `journal/index.md`, dining index (2), CONFIG (1) |
| …with `where` / `select` / `order by` / `limit` / `group by` | 7 / 6 / 1 / 0 / 0 | | |
| `index.pages()` source: all pages / `"task"` / `"dining-deal"` / `"issue"` / `"home-improvement"` | 25 / 4 / 2 / 1 / 1 | | no `index.tag`, no `index.objects` in user pages |
| `space-lua` blocks | 9 | **3** (`CONFIG.md`, `home.md`, `knowledge/dining/columbia-mo/index.md`) | |
| `tag.define` (frontmatter schemas) | 8 | 1 (CONFIG) | |
| `config.set` (live) | 8 | 1 (CONFIG) | journal prefix/template, indexPage |
| `actionButton.define` | 3 | 1 (CONFIG) | open URL, invoke Silversearch, filterBox menu |
| `event.listen` (`hooks:renderTopWidgets`) + `widget.new` | 1 + 3 | 1 (CONFIG) | "Related pages" widget for home-improvement pages |
| `space-style` | 3 | 1 | |
| transclusion `![[…]]` / federation `[[!…]]` | 1 / 3 | 1 / 1 | |
| `template.each`, `command.define`, `slashcommand.define`, `virtualPage.define`, `index.defineTag`, `space.*`/`net.*`/`shell.*` from Lua, v1 ```` ```query ```` / ```` ```template ```` | **0** | 0 | Library only (if at all) |

**Five most-used shapes:** (1) wikilinks, (2) task checkboxes, (3) hashtags, (4) `query[[from p = index.pages(tag?) where … select …]]` (36, nearly all on `home.md`), (5) `tag.define` frontmatter schemas (8) — tied with `config.set` (8).

**Space composition (what every device syncs and indexes today):**

| Folder | Pages | Body MB | Share |
|---|---|---|---|
| `signals/` (agent frictions) | 4,557 | 10.00 | 32% |
| `captures/` | 407 | 7.29 | 23% |
| `knowledge/` | 1,570 | 6.22 | 20% |
| `workspace/` | 313 | 2.54 | 8% |
| `worklogs/` + `worklog/` | 767 | 2.03 | 7% |
| everything else | 487 | ≈ 3.1 | 10% |
| **total** | 8,107 | 31.2 | |

So 62% of the bytes (19.3 MB, 5,731 pages: `signals/`, `captures/`, worklogs) are agent-written logs, and zero live queries read them.

### 8.3 Rebuild estimate (server-rendered, same space folder, parity on features actually used)

Sizes in builder sessions (one agent session ≈ one gated slice), drawn from the audit, not from SilverBullet's full feature set.

| Capability | Needed for | Rebuild approach | Size |
|---|---|---|---|
| Folder watcher → SQLite index (pages, frontmatter, tags, links, tasks, FTS5) | everything below | Node `fs.watch` + markdown parse → tables. Server-side, so the "every device indexes" cost disappears. | M |
| Markdown render: wikilinks, tasks, hashtags, frontmatter, transclusion | 1,447 + 94 + 68 pages | server-side render (a CommonMark lib + custom wikilink/task extensions) | M |
| Page view + navigation + backlinks | core | Datastar SSE page swap, M3E chrome | S (POC has the transport and view slice) |
| Editor with safe save (If-Match, 3-way merge) | daily editing | CodeMirror island, PUT through the **existing Rust `/.fs` server**, or reimplement merge | M (reuse) / L (reimplement) |
| `index.pages(tag) where/select/order by` | 36 queries / 6 pages | not a Lua runtime: either a tiny SLIQ-subset → SQL translator (5 clause shapes seen), or rewrite the 6 pages as named server views | M (translator) / S (views) |
| Space Lua actually used | 3 pages | replace, don't emulate: `tag.define` → JSON-schema validation in the indexer; `actionButton` → static config; the dining and `homeq` helpers → server views; the related-pages widget → a backlink-style panel | S–M |
| Full-text search | Silversearch button | SQLite FTS5 | S |
| Journal (prefix + template) | daily | one route + template file | S |
| Auth | prod | keep Authelia forward-auth in front; no in-app auth | S |
| Realtime / collaboration, conflict UI, revisions view | multi-device edits | SSE on file change; conflict copy; git log view | M–L |
| PWA / offline | phone | read-only cached recent pages at most | M (optional) |
| Plugs, Library ecosystem, the 17.5k-line `client/space_lua` runtime | — | **dropped**: no live use beyond the above | 0 |

Rough total for parity on used features: **≈ 10–14 sessions** (M ≈ 1–2, L ≈ 3), with editor merge and realtime as the main risk. The POC removes the transport/view-codec risk but not the markdown-render, index or editor work. What is lost: the arbitrary-Lua escape hatch, the SB plug/library ecosystem and upstream fixes; anything new costs Gren code instead of a CONFIG edit.

### 8.4 Recommendation: hybrid, staged — don't rebuild yet

1. **Now (S, fork, no ADR conflict):** add an `index.ignore` filter (gitignore patterns, in the same shape as `sync.ignore`) to the indexer's `file:changed` intake, and set both `sync.ignore` and `index.ignore` to `signals/ captures/ worklog/ worklogs/` in CONFIG. That removes 62% of bytes and 71% of pages from every device's sync *and* index, and no live query reads those folders (audit §8.2). It is the largest burden cut for the smallest diff, it touches only `plugs/index` intake (low churn), and it stacks with the WIP online mode. Those pages stay readable on demand and through MCP.
2. **Then land the WIP online-first mode** (§2–§7) after e2e + gate. Its upstream conflict surface is small (sync engine and proxy churn 5–17), apart from a few lines in the hot `client.ts` / `client_system.ts`.
3. **Rebuild only if** (a) merge tax keeps growing (already 471 behind; the hot files are upstream's hottest), or (b) Jack wants the server to own the index (cold-device cost gone, MCP and UI sharing one index). If so, build it as a **read-mostly companion first**: SQLite index + rendered views + FTS over the same folder, editing still through SB. This is the slice where the audit shows SB's runtime buys almost nothing (36 queries, 3 Lua pages), and it de-risks the editor/merge/realtime work (the L items) before committing to a full replacement.

Why not rebuild outright: the measured features Jack uses are small, but the expensive parts of a rebuild (editor with safe merge, realtime, offline) are exactly what the fork already has working. And the load burden Jack names is mostly agent-written log volume, which is fixed for an S-sized change in either world.

## 9. Execution log

* 2026-11-17 — plan written and committed (`173ad9ff`); implementation started autonomously; WIP committed `6ab966b3` (sync_mode, working_set, DirtyQueue prefetch lane, SyncEngine working set + prefetch + mode switch, SpaceSync guard, SW wiring, client prefetch, offline-mode command + kebab item). Unit suite 216 files / 2,815 tests green, `npm run check` green. **Scope changed by Jack mid-execution: stop at the plan.** Not done: e2e (`e2e/flows/online-first.test.ts`, the offline-fixture opt-in), full gate, docs/Sync.md, merge to `m3e-fork`. The branch stays unmerged.
* 2026-11-17 — §8 cost assessment added; audit script `scripts/audit/space-feature-usage.mjs`.
