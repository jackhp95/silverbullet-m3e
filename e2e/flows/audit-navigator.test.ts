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

/** Contrast of the selected row's description against the row's background,
 * read from computed styles (handles rgb() and color(srgb ...)). */
async function selectedDescriptionContrast(page: Page): Promise<number> {
  return page.evaluate(() => {
    const parse = (v: string): [number, number, number] => {
      const m = v.match(/-?[\d.]+/g)?.map(Number) ?? [0, 0, 0];
      return v.startsWith("color(")
        ? [m[0] * 255, m[1] * 255, m[2] * 255]
        : [m[0], m[1], m[2]];
    };
    const lum = ([r, g, b]: [number, number, number]) => {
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
    const row = desc.closest(".sb-nav-selected") as HTMLElement;
    const fg = lum(parse(getComputedStyle(desc).color));
    const bg = lum(parse(getComputedStyle(row).backgroundColor));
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
