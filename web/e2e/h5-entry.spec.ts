import { expect, test } from "@playwright/test";
import { installCampaignPage } from "./h5-fixture";
const id = "7fcac750-4ade-4184-8700-cc4608e0f444";
const activity = {
  id,
  name: "H5入口测试活动",
  description: "",
  mode: "instant",
  state: "active",
  starts_at: new Date(Date.now() - 60000).toISOString(),
  ends_at: new Date(Date.now() + 86400000).toISOString(),
  draw_at: null,
  per_user_limit: 1,
  miss_weight: 70,
  prizes: [{ id: "p", name: "测试奖品", stock: 10, weight: 30 }],
  inventory: { p: 10 },
  remaining: 10,
};
for (const path of ["/h5", "/h5/", `/h5/campaigns/${id}`]) {
  test(`public entry ${path} serves selected C instead of admin`, async ({
    page,
  }) => {
    await page.route("**/api/**", async (route) => {
      const name = new URL(route.request().url()).pathname;
      if (name === "/api/auth/config")
        return route.fulfill({
          json: { dev_login_enabled: true, wechat_enabled: false },
        });
      if (name === "/api/auth/me")
        return route.fulfill({
          status: 401,
          json: { error: { message: "请先登录" } },
        });
      if (name === "/api/v1/campaigns")
        return route.fulfill({ json: { items: [activity], total: 1 } });
      return route.fulfill({ json: activity });
    });
    await installCampaignPage(page, activity);
    await page.goto(path);
    await expect(page.locator("[data-campaign-name]")).toHaveText(
      activity.name,
    );
    await expect(page.locator(".gallery-photo")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "打开活动中心" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "欢迎回到拾光" }),
    ).toHaveCount(0);
    await expect(page.getByText("H5 方向初稿", { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "H5 的三种打开方式" }),
    ).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp("/h5/campaigns/" + id));
  });
}

test("empty public activity list has a usable empty state", async ({
  page,
}) => {
  await page.route("**/api/**", async (route) => {
    const name = new URL(route.request().url()).pathname;
    if (name === "/api/auth/me")
      return route.fulfill({
        status: 401,
        json: { error: { message: "请先登录" } },
      });
    if (name === "/api/auth/config")
      return route.fulfill({
        json: { dev_login_enabled: true, wechat_enabled: false },
      });
    return route.fulfill({ json: { items: [], total: 0 } });
  });
  await page.goto("/h5");
  await expect(page.locator("[data-campaign-name]")).toHaveText(
    "新的惊喜正在准备",
  );
  await expect(page.locator("[data-activity-list]")).toBeEmpty();
});

test("activity center switches the public deep link without opening admin", async ({
  page,
}) => {
  const other = {
    ...activity,
    id: "544925a7-e810-48bd-ae07-984a754ab552",
    name: "另一个定时活动",
    mode: "scheduled",
    draw_at: activity.ends_at,
    prizes: [{ id: "p2", name: "报名奖品", stock: 10, weight: 0 }],
    inventory: { p2: 10 },
  };
  await page.route("**/api/**", async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/api/auth/me")
      return route.fulfill({
        status: 401,
        json: { error: { message: "请先登录" } },
      });
    if (u.pathname === "/api/auth/config")
      return route.fulfill({
        json: { dev_login_enabled: true, wechat_enabled: false },
      });
    if (u.pathname === "/api/v1/campaigns")
      return route.fulfill({
        json: {
          items: u.searchParams.has("status") ? [activity] : [activity, other],
          total: u.searchParams.has("status") ? 1 : 2,
        },
      });
    return route.fulfill({
      json: u.pathname.endsWith(other.id) ? other : activity,
    });
  });
  await installCampaignPage(page, activity);
  await installCampaignPage(page, other);
  await page.goto("/h5");
  await expect(page.locator("[data-campaign-name]")).toHaveText(activity.name);
  await page.getByRole("button", { name: "打开活动中心" }).click();
  await page
    .getByRole("button", { name: "另一个定时活动", exact: false })
    .click();
  await expect(page.locator("[data-campaign-name]")).toHaveText(other.name);
  await expect(page).toHaveURL(new RegExp("/h5/campaigns/" + other.id));
  await expect(page.locator("[data-mode]").first()).toHaveText("定时开奖");
});
