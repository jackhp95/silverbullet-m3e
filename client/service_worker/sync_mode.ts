/**
 * How much of the space this client keeps locally.
 *
 * - `online` (default): pages load on demand; only plugs, pinned pages and the
 *   working set (recently opened + prefetched pages) are synced locally.
 * - `offline`: the whole space is synced to this device (the original
 *   offline-first behaviour), an explicit per-client opt-in.
 *
 * See docs/plans/2026-11-17-online-first-lazy-pages.md.
 */
export type SyncMode = "online" | "offline";

/** Anything but the exact stored `"offline"` value means online. */
export function syncModeFrom(stored: string | null | undefined): SyncMode {
  return stored === "offline" ? "offline" : "online";
}

/** Per-device, per-space localStorage key holding the chosen mode. */
export function syncModeStorageKey(baseURI: string): string {
  return `silverbullet.${baseURI}.syncMode`;
}

export type CandidacyContext = {
  mode: SyncMode;
  syncDocuments: boolean;
  /** `sync.ignore` gitignore filter. */
  accepts: (path: string) => boolean;
  inWorkingSet: (path: string) => boolean;
  isPinned: (path: string) => boolean;
};

const isPlug = (path: string) => path.endsWith(".plug.js");

/** The offline-mode rule: every accepted page, documents only when asked. */
function offlineCandidate(path: string, ctx: CandidacyContext): boolean {
  return ctx.accepts(path) && (ctx.syncDocuments || path.endsWith(".md"));
}

/**
 * Whether `path` gets a synced local copy. Plugs always do (worker boot needs
 * them locally); online mode narrows the offline rule to pinned and
 * working-set paths.
 */
export function isSyncCandidate(path: string, ctx: CandidacyContext): boolean {
  if (isPlug(path)) return true;
  if (!offlineCandidate(path, ctx)) return false;
  return ctx.mode === "offline" || ctx.isPinned(path) || ctx.inWorkingSet(path);
}
