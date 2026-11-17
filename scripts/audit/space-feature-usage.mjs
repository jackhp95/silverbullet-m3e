#!/usr/bin/env node
// Counts which SilverBullet dynamic-content shapes a space actually uses.
// Input: the SB page cache JSON ({generatedAt, pages:[{path, body}]}), e.g.
//   node scripts/audit/space-feature-usage.mjs ~/.claude/cache/sb-pages-cache.json
// Output: JSON with per-shape {occurrences, pages} split into user pages vs
// Library/ (installed libraries). Read-only; deterministic for a given cache.
import { readFileSync } from "node:fs";

const [cachePath] = process.argv.slice(2);
if (!cachePath) {
  console.error("usage: space-feature-usage.mjs <sb-pages-cache.json>");
  process.exit(2);
}
const cache = JSON.parse(readFileSync(cachePath, "utf8"));

const fence = (lang) => new RegExp("^```" + lang + "\\b", "gm");
const shapes = {
  "space-lua block": fence("space-lua"),
  "space-style block": fence("space-style"),
  "legacy ```query block (v1)": fence("query"),
  "legacy ```template block (v1)": fence("template"),
  "${...} inline Lua (any)": /\$\{/g,
  "query[[...]] (any)": /query\s*\[\[/g,
  "query from index.tag":
    /query\s*\[\[[\s\S]{0,200}?from\s+(\w+\s*=\s*)?index\.tag/g,
  "query with where": /query\s*\[\[[^\]]*?\bwhere\b/g,
  "query with order by": /query\s*\[\[[^\]]*?\border\s+by\b/g,
  "query with limit": /query\s*\[\[[^\]]*?\blimit\b/g,
  "query with select": /query\s*\[\[[^\]]*?\bselect\b/g,
  "query with group by": /query\s*\[\[[^\]]*?\bgroup\s+by\b/g,
  "template.each(...)": /template\.each\s*\(/g,
  "templates.* helper": /\btemplates\.\w+/g,
  "widget.* / widgets.*": /\bwidgets?\.(new|html|markdown|\w+)\s*\(/g,
  "command.define": /command\.define\s*\(/g,
  "slashcommand.define": /slash[cC]ommand\.define\s*\(/g,
  "event.listen": /event\.listen\s*\(/g,
  "index.defineTag": /index\.defineTag\s*\(/g,
  "virtualPage.define": /virtualPage\.define\s*\(/g,
  "config.set": /config\.set\s*\(/g,
  "space.* syscall in Lua":
    /\bspace\.(readPage|writePage|listPages|readFile|writeFile|getPageMeta)\s*\(/g,
  "editor.* syscall in Lua": /\beditor\.\w+\s*\(/g,
  "net/http (net.proxyFetch / http.request)":
    /\b(net\.proxyFetch|http\.request)\s*\(/g,
  "shell.run": /\bshell\.run\s*\(/g,
  "transclusion ![[...]]": /!\[\[/g,
  "federation [[!...]]": /\[\[!/g,
  "wikilink [[...]]": /(?<!!)\[\[(?!!)/g,
  "task - [ ]": /^\s*[-*] \[[ xX]\]/gm,
  "#hashtag": /(^|\s)#[A-Za-z][\w/-]*/g,
};

const queryTagRe = /from\s+(?:\w+\s*=\s*)?index\.tag\s*\(?\s*["']([^"']+)["']/g;

const bucketOf = (path) => (path.startsWith("Library/") ? "library" : "user");
const emptyStat = () => ({ occurrences: 0, pages: 0 });
const result = {
  generatedAt: cache.generatedAt,
  pages: { user: 0, library: 0 },
  shapes: {},
  queryTags: {},
};
for (const name of Object.keys(shapes)) {
  result.shapes[name] = { user: emptyStat(), library: emptyStat() };
}

for (const page of cache.pages) {
  const body = page.body ?? "";
  const bucket = bucketOf(page.path);
  result.pages[bucket]++;
  for (const [name, re] of Object.entries(shapes)) {
    const n = (body.match(re) ?? []).length;
    if (n > 0) {
      result.shapes[name][bucket].occurrences += n;
      result.shapes[name][bucket].pages++;
    }
  }
  for (const m of body.matchAll(queryTagRe)) {
    const key = `${bucket}:${m[1]}`;
    result.queryTags[key] = (result.queryTags[key] ?? 0) + 1;
  }
}

console.log(JSON.stringify(result, null, 2));
