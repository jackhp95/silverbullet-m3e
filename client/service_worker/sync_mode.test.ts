import { describe, expect, test } from "vitest";
import {
  type CandidacyContext,
  isSyncCandidate,
  syncModeFrom,
  syncModeStorageKey,
} from "./sync_mode.ts";

const ctx = (overrides: Partial<CandidacyContext> = {}): CandidacyContext => ({
  mode: "online",
  syncDocuments: false,
  accepts: () => true,
  inWorkingSet: () => false,
  isPinned: () => false,
  ...overrides,
});

describe("syncModeFrom", () => {
  test("defaults to online", () => {
    expect(syncModeFrom(null)).toBe("online");
    expect(syncModeFrom(undefined)).toBe("online");
    expect(syncModeFrom("")).toBe("online");
    expect(syncModeFrom("garbage")).toBe("online");
  });

  test("only the exact offline value opts in", () => {
    expect(syncModeFrom("offline")).toBe("offline");
    expect(syncModeFrom("online")).toBe("online");
  });
});

describe("syncModeStorageKey", () => {
  test("is scoped to the space base URI", () => {
    expect(syncModeStorageKey("https://a.example/notes")).toBe(
      "silverbullet.https://a.example/notes.syncMode",
    );
  });
});

describe("isSyncCandidate", () => {
  test("plugs are always candidates, in both modes, even when ignored", () => {
    const accepts = () => false;
    expect(isSyncCandidate("_plug/x.plug.js", ctx({ accepts }))).toBe(true);
    expect(
      isSyncCandidate("_plug/x.plug.js", ctx({ mode: "offline", accepts })),
    ).toBe(true);
  });

  test("offline mode syncs every accepted page", () => {
    expect(isSyncCandidate("a.md", ctx({ mode: "offline" }))).toBe(true);
  });

  test("offline mode keeps documents on demand unless syncDocuments", () => {
    expect(isSyncCandidate("a.png", ctx({ mode: "offline" }))).toBe(false);
    expect(
      isSyncCandidate("a.png", ctx({ mode: "offline", syncDocuments: true })),
    ).toBe(true);
  });

  test("ignored paths are never candidates", () => {
    const accepts = (p: string) => p !== "secret.md";
    expect(
      isSyncCandidate("secret.md", ctx({ mode: "offline", accepts })),
    ).toBe(false);
    expect(
      isSyncCandidate(
        "secret.md",
        ctx({ accepts, inWorkingSet: () => true, isPinned: () => true }),
      ),
    ).toBe(false);
  });

  test("online mode syncs only working-set and pinned pages", () => {
    expect(isSyncCandidate("a.md", ctx())).toBe(false);
    expect(isSyncCandidate("a.md", ctx({ inWorkingSet: () => true }))).toBe(
      true,
    );
    expect(isSyncCandidate("CONFIG.md", ctx({ isPinned: () => true }))).toBe(
      true,
    );
  });

  test("online working set still respects document rules", () => {
    expect(isSyncCandidate("a.png", ctx({ inWorkingSet: () => true }))).toBe(
      false,
    );
    expect(
      isSyncCandidate(
        "a.png",
        ctx({ inWorkingSet: () => true, syncDocuments: true }),
      ),
    ).toBe(true);
  });
});
