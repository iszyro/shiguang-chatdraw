import { expect, test } from "@playwright/test";
import { installCampaignPage } from "./h5-fixture";
const id = "7fcac750-4ade-4184-8700-cc4608e0f444";
test.beforeEach(async ({ page }) => {
  const campaign = {
    id,
    name: "登录布局",
    mode: "instant",
    state: "active",
    starts_at: new Date(Date.now() - 3600000).toISOString(),
    ends_at: new Date(Date.now() + 86400000).toISOString(),
    per_user_limit: 1,
    miss_weight: 1,
    prizes: [{ id: "p", name: "礼盒", weight: 1, stock: 10 }],
    inventory: { p: 10 },
  };
  await installCampaignPage(page, campaign);
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({ status: 401, json: { error: { message: "请先登录" } } }),
  );
  await page.route("**/api/v1/campaigns/*", (route) =>
    route.fulfill({ json: campaign }),
  );
});

for (const size of [
  { width: 320, height: 480 },
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
]) {
  test(`login dialog fits ${size.width}x${size.height} and hides unavailable methods`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.route("**/api/auth/config", (r) =>
      r.fulfill({ json: { dev_login_enabled: true, wechat_enabled: false } }),
    );
    await page.goto(`/h5/campaigns/${id}`);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "先认识一下你" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("[data-wechat]")).toBeHidden();
    const input = dialog.getByLabel("本地体验用户 ID");
    await expect(input).toBeVisible();
    await input.fill("layout-test");
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBeTruthy();
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(16);
    expect(box!.y).toBeGreaterThanOrEqual(16);
    expect(box!.x + box!.width).toBeLessThanOrEqual(size.width - 16);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height - 16);
    // A smaller visual area also needs to keep the submit control reachable.
    await page.setViewportSize({ width: size.width, height: 320 });
    await dialog
      .getByRole("button", { name: "使用体验账号登录" })
      .scrollIntoViewIfNeeded();
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBeTruthy();
    await expect(dialog.getByRole("button", { name: "关闭登录" })).toHaveCount(
      0,
    );
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
}

test("WeChat-only login uses one visible, legible action", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await page.route("**/api/auth/config", (r) =>
    r.fulfill({ json: { dev_login_enabled: false, wechat_enabled: true } }),
  );
  await page.goto(`/h5/campaigns/${id}`);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  const dialog = page.locator("#login-dialog");
  await expect(dialog.locator("[data-wechat]")).toBeVisible();
  await expect(dialog.locator("[data-wechat]")).toBeEnabled();
  await expect(dialog.locator("[data-dev-form]")).toBeHidden();
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBeTruthy();
});
