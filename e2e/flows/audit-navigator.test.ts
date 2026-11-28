import type { Page } from "@playwright/test";
import {
  NAV_MODAL_ROOT,
  navFrame,
  openPagePicker,
  runCommandViaPalette,
} from "../fixtures/actions.ts";
import { expect, gotoSilverBulletPage, test } from "../fixtures/core.ts";

// M3e audit 2026-11-16 (docs/audits/2026-11-16-m3e-audit.md, sb-19, sb-20,
// sb-26): the navigator panel is a named landmark, its scroll body is
// focusable, and the selected row's description text meets AA contrast in
// both schemes.

const SPACE = {
  "index.md": "# Index\n\nBody.\n",
  "Alpha.md":
    "---\ndescription: A page with a description line\n---\n# Alpha\n",
  "Beta.md": "# Beta\n",
};

/** Contrast of the selected row's description against what is painted
 * behind it, read from computed styles (handles rgb()/rgba() and
 * color(srgb ...)). 3.0 paints selection as a translucent wash, so the
 * backgrounds from the row up to the first opaque ancestor are composited. */
async function selectedDescriptionContrast(page: Page): Promise<number> {
  return page.evaluate(() => {
    type RGBA = [number, number, number, number];
    const parse = (v: string): RGBA => {
      const m = v.match(/-?[\d.]+/g)?.map(Number) ?? [0, 0, 0];
      if (v.startsWith("color(")) {
        return [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1];
      }
      return [m[0], m[1], m[2], m[3] ?? 1];
    };
    const over = (top: RGBA, under: RGBA): RGBA => {
      const a = top[3] + under[3] * (1 - top[3]);
      if (a === 0) return [0, 0, 0, 0];
      const mix = (i: number) =>
        (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a;
      return [mix(0), mix(1), mix(2), a];
    };
    const lum = ([r, g, b]: RGBA) => {
      const f = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const desc = document.querySelector(
      ".sb-nav-selected .sb-nav-description",
    ) as HTMLElement | null;
    if (!desc) return -1;
    const layers: RGBA[] = [];
    for (
      let el: Element | null = desc.closest(".sb-nav-selected");
      el;
      el = el.parentElement
    ) {
      const c = parse(getComputedStyle(el).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    let bgColor: RGBA = [255, 255, 255, 1];
    for (const layer of layers.reverse()) bgColor = over(layer, bgColor);
    const fgColor = over(parse(getComputedStyle(desc).color), bgColor);
    const fg = lum(fgColor);
    const bg = lum(bgColor);
    const [hi, lo] = fg > bg ? [fg, bg] : [bg, fg];
    return (hi + 0.05) / (lo + 0.05);
  });
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`navigator panel (${scheme})`, () => {
    test.use({
      colorScheme: scheme,
      viewport: { width: 411, height: 761 },
      spaceFiles: SPACE,
    });

    test("modal picker is a named dialog; its scroll body is focusable; selected description is AA", async ({
      sbServer,
      page,
    }) => {
      await gotoSilverBulletPage(page, sbServer, "index");
      expect(
        await page.evaluate(() => !!customElements.get("m3e-search-bar")),
      ).toBe(true);

      await openPagePicker(page);
      const modal = navFrame(page);
      await expect(modal).toHaveAttribute("role", "dialog");
      await expect(modal).toHaveAttribute("aria-label", /.+/);
      await expect(modal.locator(".sb-nav-body")).toHaveAttribute(
        "tabindex",
        "0",
      );

      // Rows carry a description for pages with `description` frontmatter.
      await expect(
        modal.locator(".sb-nav-row", { hasText: "Alpha" }).first(),
      ).toBeVisible();
      await page.keyboard.type("Alpha");
      await expect(modal.locator(".sb-nav-selected")).toContainText("Alpha");
      await expect(
        modal.locator(".sb-nav-selected .sb-nav-description"),
      ).toBeVisible();
      expect(await selectedDescriptionContrast(page)).toBeGreaterThanOrEqual(
        4.5,
      );
      await expect(page.locator(NAV_MODAL_ROOT)).toBeVisible();
    });
  });
}

test.describe("navigator dock", () => {
  test.use({ spaceFiles: SPACE });

  test("a docked navigator is a named region", async ({ sbPage }) => {
    await runCommandViaPalette(sbPage, "Navigate: Tree");
    const lhs = sbPage.locator(".sb-nav-root-lhs");
    await expect(lhs).toBeVisible({ timeout: 20_000 });
    await expect(lhs).toHaveAttribute("role", "region");
    await expect(lhs).toHaveAttribute("aria-label", /.+/);
  });
});
