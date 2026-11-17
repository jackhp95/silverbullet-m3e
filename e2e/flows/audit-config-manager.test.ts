import type { Locator, Page } from "@playwright/test";
import { runCommandViaPalette } from "../fixtures/actions.ts";
import { expect, test } from "../fixtures/core.ts";

// M3e audit 2026-11-16 (docs/audits/2026-11-16-m3e-audit.md, sb-21/sb-22): the
// Configuration panel's form controls carry the field label as their
// accessible name, its close control is an m3e-icon-button, and the plug-panel
// iframe has a title.

const isUpgraded = (locator: Locator, tag: string): Promise<boolean> =>
  locator.evaluate((el, t) => {
    const ctor = customElements.get(t);
    return !!ctor && el instanceof ctor;
  }, tag);

async function openConfigurationPanel(page: Page) {
  await runCommandViaPalette(page, "Configuration: Open");
}

test.describe("configuration manager: names and close control", () => {
  test.use({
    spaceFiles: { "index.md": "# Index\nConfiguration audit space.\n" },
  });

  test("every control in a field carries the field label as its accessible name", async ({
    sbPage,
  }) => {
    await openConfigurationPanel(sbPage);
    const frame = sbPage.frameLocator(".sb-modal iframe");
    await expect(frame.locator("#cfg-header")).toBeVisible();

    const fields = frame.locator(".cfg-field");
    await expect(fields.first()).toBeVisible();
    const report = await fields.evaluateAll((els) =>
      els.map((field) => {
        const label =
          field.querySelector(".cfg-field-label")?.textContent?.trim() ?? "";
        const controls = [
          ...field.querySelectorAll(
            ".cfg-field-control :is(m3e-checkbox, select, input)",
          ),
        ];
        return {
          label,
          controls: controls.map((c) => c.getAttribute("aria-label")),
        };
      }),
    );
    const withControls = report.filter((r) => r.controls.length > 0);
    expect(withControls.length).toBeGreaterThan(0);
    for (const r of withControls) {
      for (const name of r.controls) expect(name).toBe(r.label);
    }
  });

  test("close is an upgraded, named m3e-icon-button that closes the panel", async ({
    sbPage,
  }) => {
    await openConfigurationPanel(sbPage);
    const frame = sbPage.frameLocator(".sb-modal iframe");
    const close = frame.locator("m3e-icon-button#cfg-close");
    await expect(close).toBeVisible();
    expect(await isUpgraded(close, "m3e-icon-button")).toBe(true);
    await expect(close).toHaveAttribute("aria-label", "Close");

    // 48px touch target: the host is 40px, the component's own `.touch`
    // layer extends it; the visible control must not be a 4px-padded glyph.
    const box = await close.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(40);
    expect(box?.height).toBeGreaterThanOrEqual(40);

    await close.click();
    await expect(sbPage.locator(".sb-modal")).toBeHidden();
  });

  test("the plug panel iframe and its document have titles", async ({
    sbPage,
  }) => {
    await openConfigurationPanel(sbPage);
    await expect(sbPage.locator(".sb-modal iframe")).toHaveAttribute(
      "title",
      "Plug panel",
    );
    const frame = sbPage.frameLocator(".sb-modal iframe");
    await expect(frame.locator("#cfg-header")).toBeVisible();
    await expect
      .poll(() => frame.locator("html").evaluate(() => document.title))
      .toBe("Configuration");
  });
});
