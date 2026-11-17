/**
 * Online-mode prefetch (effectful edge): once a page has loaded and the
 * browser is idle, ask the service worker to pull the pages it links to, so
 * following a link is served from the local replica. Hovering or touching a
 * wikilink prefetches that one target straight away.
 *
 * What to prefetch is decided by the pure `client/lib/outgoing_links.ts`; the
 * service worker ignores targets the listing doesn't know or that are already
 * local (`SyncEngine.prefetch`).
 */
import {
  decodePageURI,
  type Path,
  parseToRef,
} from "@silverbulletmd/silverbullet/lib/ref";
import { outgoingLinkPaths, prefetchPlan } from "./lib/outgoing_links.ts";
import { parseMarkdown } from "./markdown_parser/parser.ts";
import type { EventHook } from "./plugos/hooks/event.ts";
import type { BootConfig } from "./types/ui.ts";

/** Most links of one page prefetched per load. */
export const prefetchMaxLinks = 40;

export type PrefetchDeps = {
  bootConfig: BootConfig;
  eventHook: EventHook;
  currentPath(): Path;
  currentName(): string;
  pageText(): string;
};

type NetworkInformationLike = { saveData?: boolean };

/** Prefetching only makes sense online, with a worker, off data-saver. */
function prefetchAllowed(bootConfig: BootConfig): boolean {
  const connection = (navigator as { connection?: NetworkInformationLike })
    .connection;
  return (
    bootConfig.syncMode !== "offline" &&
    !bootConfig.disableServiceWorker &&
    !connection?.saveData &&
    !!navigator.serviceWorker?.controller
  );
}

function postPrefetch(paths: Path[]): void {
  if (paths.length === 0) return;
  navigator.serviceWorker.controller?.postMessage({
    type: "prefetch-files",
    paths,
  });
}

function whenIdle(fn: () => void): void {
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(fn, { timeout: 2000 });
  } else {
    setTimeout(fn, 200);
  }
}

function prefetchLinksOfCurrentPage(deps: PrefetchDeps): void {
  if (!prefetchAllowed(deps.bootConfig)) return;
  const tree = parseMarkdown(deps.pageText());
  postPrefetch(
    prefetchPlan(outgoingLinkPaths(tree, deps.currentName()), {
      currentPath: deps.currentPath(),
      max: prefetchMaxLinks,
    }),
  );
}

/** The page a rendered wikilink points at, from its `href`. */
function wikiLinkTarget(target: EventTarget | null): Path | undefined {
  const link = (target as Element | null)?.closest?.("a.sb-wiki-link[href]");
  const href = link?.getAttribute("href");
  if (!href) return undefined;
  try {
    return parseToRef(decodePageURI(href))?.path || undefined;
  } catch {
    return undefined;
  }
}

function onLinkIntent(deps: PrefetchDeps) {
  // pointerover fires for every child crossed; one message per link entered.
  let lastPath: Path | undefined;
  return (event: Event) => {
    const path = wikiLinkTarget(event.target);
    if (path === lastPath) return;
    lastPath = path;
    if (!path || !prefetchAllowed(deps.bootConfig)) return;
    postPrefetch(
      prefetchPlan([path], { currentPath: deps.currentPath(), max: 1 }),
    );
  };
}

export function registerPrefetch(deps: PrefetchDeps): void {
  deps.eventHook.addLocalListener("editor:pageLoaded", () => {
    whenIdle(() => prefetchLinksOfCurrentPage(deps));
  });
  const intent = onLinkIntent(deps);
  document.addEventListener("pointerover", intent, { passive: true });
  document.addEventListener("touchstart", intent, { passive: true });
}
