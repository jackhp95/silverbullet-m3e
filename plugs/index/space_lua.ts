import {
  findToolBlocks,
  isLibraryPage,
} from "@silverbulletmd/silverbullet/lib/library_pages";
import type { ParseTree } from "@silverbulletmd/silverbullet/lib/tree";
import type {
  ObjectValue,
  PageMeta,
} from "@silverbulletmd/silverbullet/type/index";
import type { FrontMatter } from "./frontmatter.ts";

export type SpaceLuaObject = ObjectValue<{
  script: string;
  priority?: number;
}>;

/**
 * A `space-lua` tag query also returns any object merely *tagged* `space-lua`
 * (e.g. a page with `tags: [space-lua]`), which has no `script`. Only fenced
 * blocks emitted by `indexSpaceLua` are runnable.
 */
export function isSpaceLuaObject(o: ObjectValue<any>): o is SpaceLuaObject {
  return o.tag === "space-lua" && typeof o.script === "string";
}

export function indexSpaceLua(
  pageMeta: PageMeta,
  _frontmatter: FrontMatter,
  tree: ParseTree,
): Promise<SpaceLuaObject[]> {
  if (!isLibraryPage(pageMeta.name)) {
    return Promise.resolve([]);
  }
  return Promise.resolve(
    findToolBlocks(tree)
      .filter((b) => b.fence === "space-lua")
      .map((b) => ({
        ref: `${pageMeta.name}@${b.from}`,
        tag: "space-lua",
        range: [b.codeFrom, b.codeTo],
        script: b.code,
        ...(b.priority !== undefined ? { priority: b.priority } : {}),
      })),
  );
}
