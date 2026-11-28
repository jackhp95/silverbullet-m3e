import { expect, openLivePage, test } from "../fixtures/offline.ts";

// M3e audit 2026-11-16 (docs/audits/2026-11-16-m3e-audit.md, sb-9): the offline
// chip's error colouring comes from a stylesheet rule (top.scss), not
// an inline `style` carrying `--m3e-*` overrides.

test.describe("offline chip: error role without an inline style", () => {
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "Playwright offline service-worker emulation is validated in Chromium",
  );
  test.use({ spaceFiles: { "index.md": "Offline chip audit\n" } });

  test("chip is an upgraded m3e-chip painted with the error role, with no inline style", async ({
    page,
    context,
    sbServer,
  }) => {
    await openLivePage(page, sbServer.url, "Offline chip audit");
    await context.setOffline(true);

    const chip = page.locator("#sb-top m3e-chip.sb-offline-chip");
    await expect(chip).toBeVisible();
    await expect(chip).not.toHaveAttribute("style", /.+/);

    const probe = await chip.evaluate((el) => {
      const resolve = (name: string) => {
        const p = document.createElement("div");
        p.style.color = `var(${name})`;
        document.querySelector("m3e-theme")!.appendChild(p);
        const c = getComputedStyle(p).color;
        p.remove();
        return c;
      };
      const cs = getComputedStyle(el);
      const asColor = (v: string) => {
        const p = document.createElement("div");
        p.style.color = v;
        document.body.appendChild(p);
        const c = getComputedStyle(p).color;
        p.remove();
        return c;
      };
      return {
        defined: !!customElements.get("m3e-chip"),
        upgraded: el instanceof (customElements.get("m3e-chip") as any),
        label: asColor(cs.getPropertyValue("--m3e-chip-label-text-color")),
        outline: asColor(
          cs.getPropertyValue("--m3e-outlined-chip-outline-color"),
        ),
        error: resolve("--md-sys-color-error"),
      };
    });
    expect(probe.defined).toBe(true);
    expect(probe.upgraded).toBe(true);
    expect(probe.label).toBe(probe.error);
    expect(probe.outline).toBe(probe.error);
  });
});
