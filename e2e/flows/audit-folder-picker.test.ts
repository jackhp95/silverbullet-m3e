import { ADMIN_PASSWORD, ADMIN_USER, expect, test } from "../fixtures/core.ts";

// M3e audit 2026-11-16 (docs/audits/2026-11-16-m3e-audit.md, sb-6): the folder
// picker's Browse/Close toggle is an m3e-button (text variant), not a native
// <button> restyled into a link with a pile of utility classes.

test.use({ freshInstall: true });

test("folder picker Browse/Close is an upgraded m3e-button that toggles the browse panel", async ({
  sbServer,
  page,
}) => {
  await page.goto(`${sbServer.url}/.setup/`);
  await page.locator("#setup-username").fill(ADMIN_USER);
  await page.locator("#setup-password").fill(ADMIN_PASSWORD);
  await page.locator("#setup-password2").fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();

  const toggle = page.getByRole("button", { name: "Browse…", exact: true });
  await expect(toggle).toBeVisible();
  const state = await toggle.evaluate((el) => ({
    tag: el.localName,
    variant: el.getAttribute("variant"),
    upgraded: el instanceof (customElements.get("m3e-button") as any),
    cls: el.className,
  }));
  expect(state.tag).toBe("m3e-button");
  expect(state.variant).toBe("text");
  expect(state.upgraded).toBe(true);
  expect(state.cls).toBe("");

  await toggle.click();
  await expect(page.locator("m3e-breadcrumb")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("m3e-breadcrumb")).toHaveCount(0);
});
