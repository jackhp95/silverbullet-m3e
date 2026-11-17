#!/usr/bin/env node
// Deterministic M3e audit probe (checklist A + C) for the fork's chrome sources.
//
//   node scripts/audit/m3e-probe.mjs [--json] [--base upstream/main] [--cem <custom-elements.json>]
//   --cem checks A2/A3 against another release's manifest (e.g. the target
//   version unpacked in a scratch directory) instead of the installed one.
//
// A1  resolved @m3e/web version (installed package) vs package.json range
// A2  every <m3e-*> tag used has a module that is imported somewhere in the
//     repo's own sources (tag -> module comes from the package's CEM)
// A3  every attribute / slot on an <m3e-*> element in JSX exists in the CEM
//     of the installed version (attributes + members + deprecated slots)
// C   fork-added lines (vs --base) that match the styling-escape patterns:
//     ::part(, inline style, !important, raw colors, raw px type/shape,
//     >=3 --m3e-* overrides in one rule
//
// No dependencies; reads node_modules/@m3e/web/dist/custom-elements.json.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const base = args.includes("--base")
  ? args[args.indexOf("--base") + 1]
  : "upstream/main";
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();

const SRC_ROOTS = [
  "client",
  "plug-api/ui",
  "plugs/configuration-manager/ui",
  "plugs/object-graph/ui",
];
const SKIP =
  /(\/vendor\/|\.d\.ts$|\.test\.[jt]sx?$|\/node_modules\/|\/screenshots\/|\/fonts\/|\/images\/)/;
const CODE = /\.(tsx?|html)$/;
const STYLE = /\.(scss|css)$/;

const walk = (dir) =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (SKIP.test(`/${relative(root, p)}`)) return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const rel = (p) => relative(root, p);

// ---- CEM ----
const pkgDir = join(root, "node_modules/@m3e/web");
const cemPath = args.includes("--cem")
  ? args[args.indexOf("--cem") + 1]
  : join(pkgDir, "dist/custom-elements.json");
const cem = JSON.parse(readFileSync(cemPath));
const byTag = new Map(); // tag -> { module, attrs:Set, slots:Set }
for (const m of cem.modules) {
  for (const d of m.declarations ?? []) {
    if (!d.tagName) continue;
    const names = new Set(
      [...(d.attributes ?? []), ...(d.members ?? [])].map((a) =>
        a.name.toLowerCase(),
      ),
    );
    // inherited attributes (mixins/superclass) are listed on the CEM
    // declaration only when re-declared; keep a shared fallback set below.
    byTag.set(d.tagName, {
      module: m.path.replace(/^src\/([^/]+)\/.*$/, "$1"),
      names,
      slots: new Set((d.slots ?? []).map((s) => s.name)),
    });
  }
}
const GLOBAL_ATTRS =
  /^(class|classname|id|slot|style|ref|key|children|role|tabindex|title|hidden|part|name|disabled|lang|dir|draggable|on[a-z]+|aria-[a-z-]+|data-[a-z0-9-]+|dangerouslysetinnerhtml|autofocus|inert|translate)$/;

const version = JSON.parse(readFileSync(join(pkgDir, "package.json"))).version;
const range = JSON.parse(readFileSync(join(root, "package.json"))).dependencies[
  "@m3e/web"
];

// ---- A2: tags used vs modules imported ----
const tagUses = new Map(); // tag -> [{file,line}]
const imported = new Set();
const allCode = [...SRC_ROOTS.flatMap((r) => walk(join(root, r)))].filter((f) =>
  CODE.test(f),
);
for (const f of allCode) {
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(/import\s+["']@m3e\/web\/([a-z0-9-]+)["']/g))
    imported.add(m[1]);
  for (const m of text.matchAll(/["']@m3e\/web\/([a-z0-9-]+)["']/g))
    imported.add(m[1]);
}
// the build entry may also import modules
try {
  for (const f of ["build/build_client.ts"]) {
    for (const m of readFileSync(join(root, f), "utf8").matchAll(
      /@m3e\/web\/([a-z0-9-]+)/g,
    ))
      imported.add(m[1]);
  }
} catch {}

const a3 = [];
const isCommentLine = (l) => /^\s*(\/\/|\*|\/\*)/.test(l);
for (const f of allCode) {
  const text = readFileSync(f, "utf8");
  const lineOf = (idx) => text.slice(0, idx).split("\n").length;
  for (const m of text.matchAll(/<(m3e-[a-z0-9-]+)(?![a-z0-9-])/g)) {
    const line = lineOf(m.index);
    if (isCommentLine(text.split("\n")[line - 1])) continue;
    const tag = m[1];
    (tagUses.get(tag) ?? tagUses.set(tag, []).get(tag)).push({
      file: rel(f),
      line,
    });
    // scan to end of opening tag, respecting {} and quotes
    let i = m.index + m[0].length;
    let depth = 0;
    let q = null;
    const start = i;
    for (; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === q) q = null;
        continue;
      }
      if (depth === 0 && (c === '"' || c === "'")) q = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    // drop JSX/JS comments inside the opening tag so prose is not read as props
    const open = text
      .slice(start, i)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/[^\n]*/g, "$1");
    const info = byTag.get(tag);
    if (!info) {
      a3.push({ file: rel(f), line, tag, issue: "tag not in CEM" });
      continue;
    }
    // top-level attribute names only (depth 0)
    let d = 0;
    let s = "";
    for (const c of open) {
      if (c === "{") d++;
      if (d === 0) s += c;
      if (c === "}") d--;
    }
    s = s.replace(/"[^"]*"|'[^']*'/g, '""');
    for (const am of s.matchAll(
      /(?:^|\s)([A-Za-z_:@.][\w:.-]*)(?==|\s|\/|$)/g,
    )) {
      const a = am[1].toLowerCase();
      if (GLOBAL_ATTRS.test(a)) continue;
      if (!info.names.has(a))
        a3.push({
          file: rel(f),
          line,
          tag,
          issue: `attribute "${am[1]}" not on CEM declaration`,
        });
    }
  }
  for (const m of text.matchAll(
    /<(m3e-[a-z0-9-]+)\b[^>]*?\sslot=["']([a-z-]+)["']/g,
  )) {
    // slot on a child names a slot of the PARENT; checked by hand — list only
    // slots that exist on no component at all.
    const known = [...byTag.values()].some((v) => v.slots.has(m[2]));
    if (!known)
      a3.push({
        file: rel(f),
        line: lineOf(m.index),
        tag: m[1],
        issue: `slot "${m[2]}" exists on no m3e component`,
      });
  }
}
const unregistered = [];
for (const [tag, uses] of tagUses) {
  const info = byTag.get(tag);
  if (!info) continue;
  if (!imported.has(info.module))
    unregistered.push({ tag, module: info.module, uses: uses.length });
}

// ---- C: fork-added lines ----
const changed = execFileSync(
  "git",
  ["diff", "-U0", "--no-color", `${base}...HEAD`, "--", ...SRC_ROOTS],
  { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 },
);
const added = []; // {file,line,text}
{
  let file = null;
  let ln = 0;
  for (const l of changed.split("\n")) {
    if (l.startsWith("+++ b/")) file = l.slice(6);
    else if (l.startsWith("@@")) ln = Number(/\+(\d+)/.exec(l)[1]) - 1;
    else if (l.startsWith("+") && !l.startsWith("+++")) {
      ln++;
      if (
        file &&
        !SKIP.test(`/${file}`) &&
        (CODE.test(file) || STYLE.test(file))
      )
        added.push({ file, line: ln, text: l.slice(1) });
    } else if (!l.startsWith("-")) {
      /* context */
    }
  }
}
const PATTERNS = [
  ["C1", /::part\(/],
  ["C2", /\bstyle=(\{\{|["'{])/],
  ["C2", /\.style\.(setProperty|cssText)|\.style\.[a-zA-Z]+\s*=/],
  ["C3", /!important/],
  ["C4", /#[0-9a-fA-F]{3,8}\b(?![\w-])|\brgba?\(|\bhsla?\(|\boklch\(/],
  ["C5", /\b(font-size|border-radius|box-shadow)\s*:\s*[^;]*\b\d+(\.\d+)?px/],
  ["C7", /\b(overflow-hidden|border-0|rounded-[a-z0-9\[]+)\b/],
  ["C8", /\[--m3e-[a-z-]+:|\b[a-z-]+-\[[^\]]+\]/],
];
const cFindings = [];
for (const a of added) {
  if (isCommentLine(a.text)) continue;
  for (const [id, re] of PATTERNS)
    if (re.test(a.text)) cFindings.push({ id, ...a, text: a.text.trim() });
}
// C6: >=3 --m3e-* declarations within one {} rule of an added style block
const c6 = [];
for (const f of new Set(
  added.map((a) => a.file).filter((f) => STYLE.test(f)),
)) {
  const text = readFileSync(join(root, f), "utf8");
  const addedLines = new Set(
    added.filter((a) => a.file === f).map((a) => a.line),
  );
  const stack = [];
  text.split("\n").forEach((l, idx) => {
    const n = idx + 1;
    for (const c of l) {
      if (c === "{") {
        stack.push({ sel: l.trim(), start: n, props: [] });
      } else if (c === "}") {
        const r = stack.pop();
        if (
          r &&
          r.props.length >= 3 &&
          r.props.some((p) => addedLines.has(p.n))
        )
          c6.push({
            file: f,
            line: r.start,
            sel: r.sel,
            count: r.props.length,
          });
      }
    }
    const pm = /^\s*(--m3e-[a-z0-9-]+)\s*:/.exec(l);
    if (pm && stack.length)
      stack[stack.length - 1].props.push({ n, name: pm[1] });
  });
}

const out = {
  A1: { resolved: version, range, target: "2.12.1" },
  A2: { unregistered, importedModules: [...imported].sort() },
  A3: a3,
  tagsUsed: Object.fromEntries([...tagUses].map(([k, v]) => [k, v.length])),
  C: cFindings,
  C6: c6,
};
if (asJson) console.log(JSON.stringify(out, null, 2));
else {
  console.log(
    `A1 @m3e/web resolved ${version} (range ${range}, target 2.12.1)`,
  );
  console.log(`A2 tags used: ${tagUses.size}; unregistered modules:`);
  for (const u of unregistered)
    console.log(`   ${u.tag} -> @m3e/web/${u.module} (${u.uses} uses)`);
  console.log(`A3 ${a3.length} suspect attribute/slot uses`);
  for (const x of a3)
    console.log(`   ${x.file}:${x.line} <${x.tag}> ${x.issue}`);
  console.log(`C  ${cFindings.length} fork-added lines match escape patterns`);
  for (const x of cFindings)
    console.log(`   ${x.id} ${x.file}:${x.line}  ${x.text.slice(0, 110)}`);
  console.log(`C6 ${c6.length} rules with >=3 --m3e-* overrides`);
  for (const x of c6)
    console.log(`   ${x.file}:${x.line} ${x.sel} (${x.count})`);
}
