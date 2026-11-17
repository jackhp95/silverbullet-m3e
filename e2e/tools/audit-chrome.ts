// Chrome audit harness, round 2 (checklist D-H): boots a hermetic debug server
// over a throwaway copy of SilverBullet's own docs/ (no personal notes) and,
// for each chrome state x viewport x colour scheme, records
//   - a viewport-sized screenshot (only for the states in SHOT_STATES)
//   - an axe run (wcag2a/aa + best-practice) summarised per rule
//   - interactive controls with no accessible name
//   - interactive controls smaller than 48x48 CSS px (touch target, F2)
// into OUT_DIR/report.json. Reuses the fixtures of shoot-chrome.ts.
//
//   AXE_PATH=/path/to/axe.min.js OUT_DIR=docs/audits/2026-11-16-m3e-audit/before \
//     npx tsx e2e/tools/audit-chrome.ts        (ONLY=standalone: setup wizard only)
import { chromium, type Frame, type Page } from "@playwright/test";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getFreePort,
  mod,
  spawnServerProcess,
  waitForServer,
} from "../fixtures/core.ts";

const OUT_DIR =
  process.env.OUT_DIR ?? "docs/audits/2026-11-16-m3e-audit/before";
const AXE_PATH = process.env.AXE_PATH;
const VIEWPORTS = [
  { name: "411", width: 411, height: 761 },
  { name: "1280", width: 1280, height: 720 },
] as const;
const SCHEMES = ["light", "dark"] as const;

type State = {
  id: string;
  /** Viewport x scheme combos that get a saved PNG (axe always runs). */
  shot: (vp: string, scheme: string) => boolean;
  open: (page: Page, url: string) => Promise<void>;
  close?: (page: Page) => Promise<void>;
  frame?: string;
};

const waitReady = async (page: Page) => {
  await page
    .locator("#sb-editor .cm-editor")
    .waitFor({ state: "visible", timeout: 60_000 });
  await page.waitForFunction(
    () => (globalThis as any).sbRuntime?.ready === true,
    undefined,
    { timeout: 60_000 },
  );
};

const runCommand = async (page: Page, name: string) => {
  await page.keyboard.press(`${mod}+/`);
  const input = page.locator(".sb-nav-root-modal input.sb-nav-input");
  await input.waitFor();
  await input.fill(name);
  // Enter runs the FIRST row: wait until that row is the command asked for.
  await page.waitForFunction(
    (n) =>
      document
        .querySelector(".sb-nav-root-modal .sb-nav-row .sb-nav-primary")
        ?.textContent?.includes(n),
    name,
  );
  await page.keyboard.press("Enter");
};

/** Shadow-DOM transitions (m3e dialog/menu entrances) are invisible to
 * `document.getAnimations()`, so settle on the pixels: screenshot until two
 * consecutive frames are byte-identical (bounded), then return that frame. */
const stableShot = async (page: Page): Promise<Buffer> => {
  let prev = await page.screenshot();
  for (let i = 0; i < 40; i++) {
    const next = await page.screenshot();
    if (next.equals(prev)) return next;
    prev = next;
  }
  return prev;
};

const STATES: State[] = [
  {
    id: "page",
    shot: () => true,
    open: async (page, url) => {
      await page.goto(`${url}/CHANGELOG?headless=1`);
      await waitReady(page);
    },
  },
  {
    id: "picker",
    shot: () => true,
    open: async (page, url) => {
      await page.goto(`${url}/Architecture?headless=1`);
      await waitReady(page);
      await page.keyboard.press(`${mod}+k`);
      await page.locator(".sb-nav-root-modal").waitFor();
    },
    close: async (page) => {
      await page.keyboard.press("Escape");
      await page.locator(".sb-nav-root-modal").waitFor({ state: "hidden" });
    },
  },
  {
    id: "palette",
    shot: () => true,
    open: async (page, url) => {
      await page.goto(`${url}/Architecture?headless=1`);
      await waitReady(page);
      await page.keyboard.press(`${mod}+/`);
      await page.locator(".sb-nav-root-modal").waitFor();
    },
  },
  {
    id: "sidebar",
    shot: (_vp, scheme) => scheme === "light",
    open: async (page, url) => {
      await page.goto(`${url}/Architecture?headless=1`);
      await waitReady(page);
      await runCommand(page, "Navigate: Tree");
      await page
        .locator(".sb-nav-root-lhs, .sb-nav-root-modal")
        .first()
        .waitFor();
    },
  },
  {
    id: "kebab",
    shot: (_vp, scheme) => scheme === "light",
    open: async (page, url) => {
      await page.goto(`${url}/Architecture?headless=1`);
      await waitReady(page);
      await page.locator('[aria-label="More actions"]').first().click();
      await page
        .locator("#sb-app-bar-menu m3e-menu-item")
        .first()
        .waitFor({ state: "visible" });
    },
  },
  {
    id: "dialog",
    shot: (_vp, scheme) => scheme === "light",
    open: async (page, url) => {
      await page.goto(`${url}/Architecture?headless=1`);
      await waitReady(page);
      await page.evaluate(() => {
        void (globalThis as any).client.clientSystem.localSyscall(
          "editor.confirm",
          ["Delete this page? This cannot be undone."],
        );
      });
      await page.locator("m3e-dialog[open]").waitFor();
    },
  },
  {
    id: "settings",
    shot: (_vp, scheme) => scheme === "light",
    frame: ".sb-modal iframe",
    open: async (page, url) => {
      await page.goto(`${url}/Architecture?headless=1`);
      await waitReady(page);
      await runCommand(page, "Configuration: Open");
      await page
        .frameLocator(".sb-modal iframe")
        .locator("#cfg-header")
        .waitFor();
    },
  },
];

// Runs inside the page (or an iframe): controls without a name / too small.
const A11Y_PROBE = () => {
  const interactive = [
    "a[href]",
    "button",
    "input:not([type=hidden])",
    "textarea",
    "select",
    "[role=button]",
    "[role=tab]",
    "[role=menuitem]",
    "[role=option]",
    "[role=checkbox]",
    "m3e-button",
    "m3e-icon-button",
    "m3e-fab",
    "m3e-chip",
    "m3e-assist-chip",
    "m3e-tab",
    "m3e-menu-item",
    "m3e-list-item",
    "m3e-list-action",
    "m3e-checkbox",
    "m3e-breadcrumb-item",
  ].join(",");
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return (
      r.width > 0 &&
      r.height > 0 &&
      cs.visibility !== "hidden" &&
      cs.display !== "none" &&
      r.bottom > 0 &&
      r.right > 0 &&
      r.top < innerHeight &&
      r.left < innerWidth
    );
  };
  const describe = (el: Element) =>
    `${el.localName}${el.id ? `#${el.id}` : ""}${
      el.className && typeof el.className === "string"
        ? `.${el.className.split(/\s+/).filter(Boolean).slice(0, 2).join(".")}`
        : ""
    }`;
  const nameOf = (el: Element): string => {
    const aria = el.getAttribute("aria-label")?.trim();
    if (aria) return aria;
    const lb = el.getAttribute("aria-labelledby");
    if (lb) {
      const t = lb
        .split(/\s+/)
        .map((i) => document.getElementById(i)?.textContent?.trim() ?? "")
        .join(" ")
        .trim();
      if (t) return t;
    }
    const title = el.getAttribute("title")?.trim();
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    // icon glyph names (material symbols ligatures) are not accessible names
    const icons = [...el.querySelectorAll("m3e-icon")]
      .map((i) => (i.textContent ?? "").trim() || i.getAttribute("name") || "")
      .filter(Boolean);
    let t = text;
    for (const i of icons) t = t.replace(i, "").trim();
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      return (
        el.labels?.[0]?.textContent?.trim() ||
        el.getAttribute("placeholder")?.trim() ||
        ""
      );
    }
    return t || title || "";
  };
  const unnamed: string[] = [];
  const small: { el: string; w: number; h: number; name: string }[] = [];
  const seen = new Set<Element>();
  for (const el of document.querySelectorAll(interactive)) {
    if (seen.has(el) || !visible(el)) continue;
    seen.add(el);
    if (el.closest("[inert]") || el.closest("[aria-hidden=true]")) continue;
    const name = nameOf(el);
    if (!name) unnamed.push(describe(el));
    const r = el.getBoundingClientRect();
    if (r.width < 47.5 || r.height < 47.5)
      small.push({
        el: describe(el),
        w: Math.round(r.width),
        h: Math.round(r.height),
        name: name.slice(0, 30),
      });
  }
  return { unnamed, small };
};

async function axeRun(target: Page | Frame) {
  if (!AXE_PATH) return [];
  await target.addScriptTag({ path: AXE_PATH });
  return target.evaluate(async () => {
    const r = await (globalThis as any).axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "best-practice"],
    });
    return r.violations.map((v: any) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.length,
      sample: v.nodes.slice(0, 3).map((n: any) => n.target.join(" ")),
    }));
  });
}

/** Standalone (non-editor) pages: the first-run setup wizard, served by a
 * server booted on an empty directory (no `--single`). */
async function standalonePhase(report: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), "audit-setup-"));
  const port = await getFreePort();
  const proc = spawnServerProcess(dir, port, { singleSpace: false });
  const url = `http://127.0.0.1:${port}`;
  try {
    await waitForServer(`${url}/.setup/`);
    const browser = await chromium.launch();
    for (const vp of VIEWPORTS) {
      for (const scheme of SCHEMES) {
        const ctx = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          colorScheme: scheme,
          ...(vp.width < 600 ? { isMobile: true, hasTouch: true } : {}),
        });
        await ctx.addInitScript("globalThis.__name = (f) => f;");
        const page = await ctx.newPage();
        const key = `setup-${vp.name}-${scheme}`;
        try {
          await page.goto(`${url}/.setup/`);
          await page
            .getByRole("heading", { name: "Welcome to SilverBullet" })
            .waitFor();
          const frame = await stableShot(page);
          if (scheme === "light" || vp.name === "411")
            writeFileSync(join(OUT_DIR, `${key}.png`), frame);
          report[key] = {
            theme: await page.evaluate(() => ({
              count: document.querySelectorAll("m3e-theme").length,
              variant:
                document.querySelector("m3e-theme")?.getAttribute("variant") ??
                null,
            })),
            a11y: await page.evaluate(A11Y_PROBE),
            axe: await axeRun(page),
          };
        } catch (e) {
          report[key] = { error: String(e).slice(0, 300) };
        }
        await ctx.close();
      }
    }
    await browser.close();
  } finally {
    proc.kill();
  }
}

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  const space = mkdtempSync(join(tmpdir(), "audit-space-"));
  cpSync("docs", space, { recursive: true });
  const port = await getFreePort();
  const proc = spawnServerProcess(space, port);
  const url = `http://127.0.0.1:${port}`;
  const report: Record<string, unknown> = {};
  try {
    await waitForServer(`${url}/.ping`);
    const browser = await chromium.launch();
    for (const vp of process.env.ONLY === "standalone" ? [] : VIEWPORTS) {
      for (const scheme of SCHEMES) {
        for (const state of STATES) {
          const ctx = await browser.newContext({
            viewport: { width: vp.width, height: vp.height },
            deviceScaleFactor: 1,
            colorScheme: scheme,
            ...(vp.width < 600 ? { isMobile: true, hasTouch: true } : {}),
          });
          await ctx.addInitScript("globalThis.__name = (f) => f;");
          const page = await ctx.newPage();
          const key = `${state.id}-${vp.name}-${scheme}`;
          try {
            await state.open(page, url);
            const frame = await stableShot(page);
            if (state.shot(vp.name, scheme))
              writeFileSync(join(OUT_DIR, `${key}.png`), frame);
            const entry: Record<string, unknown> = {
              theme: await page.evaluate(() => {
                const t = document.querySelector("m3e-theme") as any;
                return {
                  variant: t?.getAttribute("variant") ?? null,
                  motion: t?.getAttribute("motion") ?? null,
                  scheme: t?.scheme,
                  count: document.querySelectorAll("m3e-theme").length,
                };
              }),
              a11y: await page.evaluate(A11Y_PROBE),
              axe: await axeRun(page),
            };
            if (state.frame) {
              const handle = await page.locator(state.frame).elementHandle();
              const frame = await handle?.contentFrame();
              if (frame) {
                entry.frameA11y = await frame.evaluate(A11Y_PROBE);
                entry.frameAxe = await axeRun(frame);
              }
            }
            report[key] = entry;
          } catch (e) {
            report[key] = { error: String(e).slice(0, 300) };
          }
          await ctx.close();
        }
      }
    }
    await browser.close();
    await standalonePhase(report);
    writeFileSync(
      join(OUT_DIR, "report.json"),
      JSON.stringify(report, null, 2),
    );
    console.log(`wrote ${join(OUT_DIR, "report.json")}`);
  } finally {
    proc.kill();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
