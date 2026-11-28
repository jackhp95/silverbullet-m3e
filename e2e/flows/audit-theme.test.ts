import { expect, gotoSilverBulletPage, test } from "../fixtures/core.ts";

// M3e audit 2026-11-16 (docs/audits/2026-11-16-m3e-audit.md, sb-2): the single
// `<m3e-theme>` pins `variant` and `motion` instead of riding on the
// library's defaults, which changed between @m3e/web 2.7.x and 2.12.x.

test.describe("m3e-theme is pinned, not defaulted", () => {
  test.use({
    spaceFiles: { "index.md": "# Index\n\nTheme pin test space.\n" },
  });

  test("one upgraded m3e-theme with variant neutral and motion standard", async ({
    sbServer,
    page,
  }) => {
    await gotoSilverBulletPage(page, sbServer, "index");

    await expect(page.locator("m3e-theme")).toHaveCount(1);
    const state = await page.evaluate(() => {
      const el = document.querySelector("m3e-theme") as any;
      return {
        defined: !!customElements.get("m3e-theme"),
        upgraded: el instanceof (customElements.get("m3e-theme") as any),
        variantAttr: el.getAttribute("variant"),
        motionAttr: el.getAttribute("motion"),
        variantProp: el.variant,
        motionProp: el.motion,
      };
    });
    expect(state.defined).toBe(true);
    expect(state.upgraded).toBe(true);
    expect(state.variantAttr).toBe("neutral");
    expect(state.motionAttr).toBe("standard");
    expect(state.variantProp).toBe("neutral");
    expect(state.motionProp).toBe("standard");
  });

  test("every m3e tag the page uses is a registered custom element", async ({
    sbServer,
    page,
  }) => {
    await gotoSilverBulletPage(page, sbServer, "index");
    const missing = await page.evaluate(() => {
      const tags = new Set(
        [...document.querySelectorAll("*")]
          .map((e) => e.localName)
          .filter((n) => n.startsWith("m3e-")),
      );
      return [...tags].filter((t) => !customElements.get(t));
    });
    expect(missing).toEqual([]);
  });
});
