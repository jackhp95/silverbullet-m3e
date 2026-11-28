import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/core.ts";

// M3e audit 2026-11-16 (docs/audits/2026-11-16-m3e-audit.md, sb-27): the
// standalone pages render inside one pinned <m3e-theme>. Without it, text in
// an m3e-form-field kept the library's built-in dark on-surface and was
// unreadable on the dark page (axe color-contrast, serious).

// The first-run wizard is served only by a server booted on an empty dir.
test.use({ freshInstall: true });

/** WCAG contrast of `selector`'s text against the page background. */
async function contrastOf(page: Page, selector: string): Promise<number> {
  return page.evaluate((sel) => {
    const rgb = (v: string): [number, number, number] => {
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
    const el = document.querySelector(sel) as HTMLElement;
    const fg = lum(rgb(getComputedStyle(el).color));
    const bg = lum(rgb(getComputedStyle(document.body).backgroundColor));
    const [hi, lo] = fg > bg ? [fg, bg] : [bg, fg];
    return (hi + 0.05) / (lo + 0.05);
  }, selector);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`setup wizard theme (${scheme})`, () => {
    test.use({ colorScheme: scheme });

    test("renders inside one pinned, upgraded m3e-theme and field text is readable", async ({
      sbServer,
      page,
    }) => {
      await page.goto(`${sbServer.url}/.setup/`);
      await expect(
        page.getByRole("heading", { name: "Welcome to SilverBullet" }),
      ).toBeVisible();

      await expect(page.locator("m3e-theme")).toHaveCount(1);
      const state = await page.evaluate(() => {
        const el = document.querySelector("m3e-theme") as any;
        const tags = new Set(
          [...document.querySelectorAll("*")]
            .map((e) => e.localName)
            .filter((n) => n.startsWith("m3e-")),
        );
        return {
          upgraded: el instanceof (customElements.get("m3e-theme") as any),
          variant: el.getAttribute("variant"),
          motion: el.getAttribute("motion"),
          missing: [...tags].filter((t) => !customElements.get(t)),
        };
      });
      expect(state.upgraded).toBe(true);
      expect(state.variant).toBe("neutral");
      expect(state.motion).toBe("standard");
      expect(state.missing).toEqual([]);

      // The pre-filled username is real typed-style text inside an
      // m3e-form-field: it must contrast with the page in both schemes.
      expect(await contrastOf(page, "#setup-username")).toBeGreaterThanOrEqual(
        4.5,
      );
    });
  });
}
