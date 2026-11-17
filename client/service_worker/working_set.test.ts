import { describe, expect, test } from "vitest";
import {
  emptyWorkingSet,
  evictOverflow,
  touch,
  workingSetFromJSON,
  workingSetToJSON,
} from "./working_set.ts";

const never = () => false;

describe("working set", () => {
  test("touch adds a path without mutating the input", () => {
    const ws = emptyWorkingSet();
    const next = touch(ws, "a.md", 1);
    expect(ws.size).toBe(0);
    expect(next.get("a.md")).toBe(1);
  });

  test("touch refreshes an existing entry", () => {
    const ws = touch(touch(emptyWorkingSet(), "a.md", 1), "a.md", 5);
    expect(ws.get("a.md")).toBe(5);
    expect(ws.size).toBe(1);
  });

  test("evictOverflow keeps everything under the cap", () => {
    const ws = touch(touch(emptyWorkingSet(), "a.md", 1), "b.md", 2);
    const { kept, evicted } = evictOverflow(ws, 2, never);
    expect([...kept.keys()].sort()).toEqual(["a.md", "b.md"]);
    expect(evicted).toEqual([]);
  });

  test("evictOverflow drops least recently touched first", () => {
    const ws = [
      ["a.md", 3],
      ["b.md", 1],
      ["c.md", 2],
      ["d.md", 4],
    ].reduce(
      (acc, [p, t]) => touch(acc, p as string, t as number),
      emptyWorkingSet(),
    );
    const { kept, evicted } = evictOverflow(ws, 2, never);
    expect(evicted.sort()).toEqual(["b.md", "c.md"]);
    expect([...kept.keys()].sort()).toEqual(["a.md", "d.md"]);
  });

  test("pinned paths never count against the cap nor get evicted", () => {
    const ws = [
      ["CONFIG.md", 0],
      ["a.md", 1],
      ["b.md", 2],
    ].reduce(
      (acc, [p, t]) => touch(acc, p as string, t as number),
      emptyWorkingSet(),
    );
    const { kept, evicted } = evictOverflow(ws, 1, (p) => p === "CONFIG.md");
    expect(evicted).toEqual(["a.md"]);
    expect([...kept.keys()].sort()).toEqual(["CONFIG.md", "b.md"]);
  });

  test("JSON round trip", () => {
    const ws = touch(touch(emptyWorkingSet(), "a.md", 1), "b/c.md", 2);
    expect(workingSetFromJSON(workingSetToJSON(ws))).toEqual(ws);
  });

  test("fromJSON tolerates missing or malformed input", () => {
    expect(workingSetFromJSON(undefined).size).toBe(0);
    expect(workingSetFromJSON("nope").size).toBe(0);
    expect(workingSetFromJSON({ "a.md": "x", "b.md": 3 })).toEqual(
      new Map([["b.md", 3]]),
    );
  });
});
