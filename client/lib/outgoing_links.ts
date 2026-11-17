/**
 * Outgoing links of a page, for online-mode prefetch: the pages a reader is
 * likely to open next. Pure — the caller parses and decides what to send.
 */
import {
  isMarkdownPath,
  type Path,
  parseToRef,
} from "@silverbulletmd/silverbullet/lib/ref";
import {
  isLocalURL,
  resolveMarkdownLink,
} from "@silverbulletmd/silverbullet/lib/resolve";
import {
  findNodeOfType,
  type ParseTree,
  renderToText,
  traverseTree,
} from "@silverbulletmd/silverbullet/lib/tree";
import { mdLinkRegex } from "../markdown_parser/constants.ts";

function wikiLinkPath(node: ParseTree): Path | undefined {
  const target = findNodeOfType(node, "WikiLinkPage")?.children?.[0].text;
  const ref = target ? parseToRef(target) : null;
  return ref?.path || undefined;
}

function markdownLinkPath(node: ParseTree, pageName: string): Path | undefined {
  mdLinkRegex.lastIndex = 0;
  const url = mdLinkRegex.exec(renderToText(node))?.groups?.url;
  if (!url || !isLocalURL(url)) return undefined;
  try {
    const ref = parseToRef(resolveMarkdownLink(pageName, decodeURI(url)));
    return ref?.path || undefined;
  } catch {
    // Malformed percent-encoding: not a link we can follow.
    return undefined;
  }
}

/** Link targets in document order, deduped; same-page links dropped. */
export function outgoingLinkPaths(tree: ParseTree, pageName: string): Path[] {
  const found: Path[] = [];
  traverseTree(tree, (node) => {
    if (node.type === "WikiLink") {
      const path = wikiLinkPath(node);
      if (path) found.push(path);
      return true;
    }
    if (node.type === "Link") {
      const path = markdownLinkPath(node, pageName);
      if (path) found.push(path);
      return true;
    }
    return false;
  });
  return [...new Set(found)];
}

/** Which of `paths` to prefetch: other markdown pages, at most `max`. */
export function prefetchPlan(
  paths: Path[],
  opts: { currentPath: Path; max: number },
): Path[] {
  return paths
    .filter((path) => isMarkdownPath(path) && path !== opts.currentPath)
    .slice(0, opts.max);
}
