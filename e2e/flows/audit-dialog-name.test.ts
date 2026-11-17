import { expect, gotoSilverBulletPage, test } from "../fixtures/core.ts";

// M3e audit 2026-11-16 (docs/audits/2026-11-16-m3e-audit.md, sb-28): axe's
// `aria-dialog-name` flags the confirm dialog, but the browser computes the
// name correctly -- m3e-dialog points aria-labelledby at its header <slot>,
// which axe cannot resolve through the shadow boundary. This pins the real
// behaviour (the name a screen reader gets) so the false positive stays one.

test.describe("confirm dialog accessible name", () => {
  test.use({
    viewport: { width: 411, height: 761 },
    spaceFiles: { "index.md": "# Index\n\nBody.\n" },
  });

  test("m3e-dialog is registered and exposes its header as the alertdialog name", async ({
    sbServer,
    page,
  }) => {
    await gotoSilverBulletPage(page, sbServer, "index");
    await page.evaluate(() => {
      void (globalThis as any).client.clientSystem.localSyscall(
        "editor.confirm",
        ["Delete this page? This cannot be undone."],
      );
    });
    await expect(page.locator("m3e-dialog[open]")).toHaveCount(1);
    expect(await page.evaluate(() => !!customElements.get("m3e-dialog"))).toBe(
      true,
    );
    await expect(
      page.getByRole("alertdialog", { name: /Delete this page/ }),
    ).toHaveCount(1);

    // Cancel is a named, upgraded m3e-button.
    const cancel = page.getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeVisible();
    await cancel.click();
    await expect(page.locator("m3e-dialog[open]")).toHaveCount(0);
  });
});
