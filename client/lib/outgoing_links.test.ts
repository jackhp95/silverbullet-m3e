import type { Path } from "@silverbulletmd/silverbullet/lib/ref";
import { describe, expect, test } from "vitest";
import { parseMarkdown } from "../markdown_parser/parser.ts";
import { outgoingLinkPaths, prefetchPlan } from "./outgoing_links.ts";

const links = (text: string, page = "Home") =>
  outgoingLinkPaths(parseMarkdown(text), page);

describe("outgoingLinkPaths", () => {
  test("collects wikilink targets as paths", () => {
    expect(links("See [[Alpha]] and [[Beta/Gamma]].")).toEqual([
      "Alpha.md",
      "Beta/Gamma.md",
    ]);
  });

  test("strips headers, positions and aliases", () => {
    expect(links("[[Alpha#Intro]] [[Beta@12]] [[Gamma|the gamma]]")).toEqual([
      "Alpha.md",
      "Beta.md",
      "Gamma.md",
    ]);
  });

  test("skips same-page links and dedupes", () => {
    expect(links("[[#Heading]] [[Alpha]] [[Alpha#x]]")).toEqual(["Alpha.md"]);
  });

  test("keeps document wikilinks as their own path", () => {
    expect(links("![[pic.png]] [[report.pdf]]")).toEqual([
      "pic.png",
      "report.pdf",
    ]);
  });

  test("resolves local markdown links relative to the page", () => {
    expect(
      links("[up](../Other.md) [here](Sib.md) [abs](/Root.md)", "Dir/Page"),
    ).toEqual(["Other.md", "Dir/Sib.md", "Root.md"]);
  });

  test("ignores external URLs", () => {
    expect(links("[x](https://example.com/a.md) <https://x.y>")).toEqual([]);
  });

  test("ignores links inside code", () => {
    expect(links("`[[Nope]]`\n\n```\n[[Nope2]]\n```\n[[Yes]]")).toEqual([
      "Yes.md",
    ]);
  });
});

describe("prefetchPlan", () => {
  test("drops the current page and caps the count", () => {
    const paths: Path[] = ["Home.md", "a.md", "b.md", "c.md"];
    expect(prefetchPlan(paths, { currentPath: "Home.md", max: 2 })).toEqual([
      "a.md",
      "b.md",
    ]);
  });

  test("only markdown pages are prefetched", () => {
    expect(
      prefetchPlan(["a.md", "pic.png"], { currentPath: "Home.md", max: 10 }),
    ).toEqual(["a.md"]);
  });
});
