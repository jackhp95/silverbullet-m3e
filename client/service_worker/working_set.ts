/**
 * The online-mode working set: paths this client keeps a synced local copy of
 * (besides plugs and pinned pages), keyed to the time they were last opened or
 * prefetched. Bounded LRU; an evicted path simply stops being a sync
 * candidate, and the sync engine pushes any unpushed edit before it drops the
 * local copy.
 */
export type WorkingSet = ReadonlyMap<string, number>;

/** Upper bound on non-pinned working-set entries. */
export const workingSetCap = 250;

export function emptyWorkingSet(): WorkingSet {
  return new Map();
}

export function touch(ws: WorkingSet, path: string, now: number): WorkingSet {
  return new Map(ws).set(path, now);
}

/**
 * Splits `ws` into the entries to keep and the least recently touched paths
 * beyond `cap`. Pinned paths are always kept and don't count against the cap.
 */
export function evictOverflow(
  ws: WorkingSet,
  cap: number,
  isPinned: (path: string) => boolean,
): { kept: WorkingSet; evicted: string[] } {
  const unpinned = [...ws.entries()]
    .filter(([path]) => !isPinned(path))
    .sort(([, a], [, b]) => b - a);
  const evicted = unpinned.slice(cap).map(([path]) => path);
  if (evicted.length === 0) return { kept: ws, evicted };
  const dropped = new Set(evicted);
  const kept = new Map([...ws].filter(([path]) => !dropped.has(path)));
  return { kept, evicted };
}

export function workingSetToJSON(ws: WorkingSet): Record<string, number> {
  return Object.fromEntries(ws);
}

export function workingSetFromJSON(json: unknown): WorkingSet {
  if (!json || typeof json !== "object") return emptyWorkingSet();
  return new Map(
    Object.entries(json).filter(
      (entry): entry is [string, number] => typeof entry[1] === "number",
    ),
  );
}
