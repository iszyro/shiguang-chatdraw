import { expect, test } from "@playwright/test";
import { installCampaignPage } from "./h5-fixture";

const campaignID = "7fcac750-4ade-4184-8700-cc4608e0f444";
const campaign = {
  id: campaignID,
  name: "时光",
  description: "中奖后联系主办方领取",
  mode: "instant",
  state: "active",
  starts_at: new Date(Date.now() - 3600000).toISOString(),
  ends_at: new Date(Date.now() + 86400000).toISOString(),
  draw_at: null,
  per_user_limit: 1,
  miss_weight: 70,
  entries: 105,
  winners: 25,
  remaining: 85,
  prizes: [
    {
      id: "prize-a",
      name: "二等",
      image_url: "https://example.com/gift.png",
      weight: 30,
      stock: 100,
    },
    { id: "prize-b", name: "特等", weight: 1, stock: 10 },
  ],
  inventory: { "prize-a": 79, "prize-b": 6 },
};

for (const direction of [3]) {
  test(`H5 C: local login, safe retry and personal records`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.route("https://example.com/gift.png", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="43" height="43"/>',
      }),
    );
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let signedIn = false,
      submitted = false;
    const keys: string[] = [];
    const result = {
      id: "draw-test-id",
      campaign_id: campaignID,
      campaign_name: "时光",
      user_id: "user-local",
      status: "won",
      prize_name: "二等",
      created_at: new Date().toISOString(),
      claimed_at: null,
    };
    await page.route("**/api/**", async (route) => {
      const r = route.request(),
        u = new URL(r.url());
      if (u.pathname === "/api/auth/config")
        return route.fulfill({
          json: {
            dev_login_enabled: true,
            wechat_enabled: false,
          },
        });
      if (u.pathname === "/api/auth/me")
        return signedIn
          ? route.fulfill({
              json: {
                id: "user-local",
                display_name: "体验用户 local-demo",
                provider: "development",
              },
            })
          : route.fulfill({
              status: 401,
              json: { error: { message: "请先登录" } },
            });
      if (u.pathname === "/api/auth/dev-login") {
        signedIn = true;
        return route.fulfill({
          json: {
            id: "user-local",
            display_name: "体验用户 local-demo",
            provider: "development",
          },
        });
      }
      if (u.pathname === `/api/v1/campaigns/${campaignID}`)
        return route.fulfill({ json: campaign });
      if (u.pathname.endsWith("/me"))
        return route.fulfill({
          json: {
            used: submitted ? 1 : 0,
            remaining: submitted ? 0 : 1,
            latest_record: submitted ? result : null,
          },
        });
      if (u.pathname.endsWith("/draw")) {
        keys.push(r.headers()["idempotency-key"]);
        if (keys.length === 1)
          return route.fulfill({
            status: 503,
            json: { error: { message: "请求繁忙，请保留原请求重试" } },
          });
        submitted = true;
        return route.fulfill({ json: result });
      }
      if (u.pathname === "/api/v1/me/records")
        return route.fulfill({
          json: { items: submitted ? [result] : [], total: submitted ? 1 : 0 },
        });
      throw new Error("unexpected API: " + u.pathname);
    });
    await installCampaignPage(page, campaign);
    await page.goto(`/h5/campaigns/${campaignID}`);
    await expect(page.locator("[data-campaign-name]")).toHaveText("时光");
    const prizeImage = page.locator("[data-prizes] img");
    await expect(prizeImage).toHaveAttribute(
      "src",
      "https://example.com/gift.png",
    );
    await prizeImage.dispatchEvent("error");
    await expect(prizeImage).toHaveCount(0);
    await expect(page.locator(".prize-symbol").first()).toHaveText("礼");
    await expect(page.locator("[data-prizes]")).toContainText("29.70%");
    await expect(page.locator("[data-prizes]")).toContainText("0.99%");
    await page.screenshot({
      path: `test-results/h5-c-mobile.png`,
      fullPage: true,
    });
    await page.locator(".footer [data-participate]").click();
    await expect(
      page.getByRole("dialog", { name: "先认识一下你" }),
    ).toBeVisible();
    await page.getByLabel("本地体验用户 ID").fill("local-demo");
    await page.getByRole("button", { name: "使用体验账号登录" }).click();
    await expect(
      page.getByRole("dialog", { name: "先认识一下你" }),
    ).not.toBeVisible();
    await page.locator(".footer [data-participate]").click();
    await expect(page.locator("[data-error]")).toContainText("请求繁忙");
    await page.locator(".footer [data-participate]").click();
    await expect(
      page.getByRole("dialog", { name: "这份幸运属于你" }),
    ).toBeVisible();
    expect(keys.length).toBe(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toBe(keys[1]);
    await page.getByRole("button", { name: "收下这份心情" }).click();
    await page.getByRole("button", { name: "我的参与记录" }).click();
    await expect(page.locator("[data-record-list]")).toContainText("已中奖");
    await page.getByRole("button", { name: "关闭记录" }).click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({
      path: `test-results/h5-c-desktop.png`,
      fullPage: true,
    });
    expect(errors).toEqual([]);
  });
}

test("scheduled H5 enrolls once and refreshes the published result", async ({
  page,
}) => {
  let entered = false,
    settled = false;
  let calls = 0;
  const record = {
    id: "scheduled-test-id",
    campaign_id: campaignID,
    campaign_name: "时光",
    user_id: "scheduled-user",
    status: "pending",
    prize_name: null as string | null,
    created_at: new Date().toISOString(),
    claimed_at: null,
  };
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/config")
      return route.fulfill({
        json: { dev_login_enabled: true, wechat_enabled: false },
      });
    if (path === "/api/auth/me")
      return route.fulfill({
        json: {
          id: "scheduled-user",
          display_name: "体验用户",
          provider: "development",
        },
      });
    if (path === `/api/v1/campaigns/${campaignID}`)
      return route.fulfill({
        json: {
          ...campaign,
          mode: "scheduled",
          state: settled ? "completed" : "active",
          draw_at: new Date(Date.now() + 86400000).toISOString(),
          prizes: campaign.prizes.map((p) => ({ ...p, weight: 0 })),
          miss_weight: 0,
        },
      });
    if (path.endsWith("/entries")) {
      entered = true;
      calls++;
      return route.fulfill({ json: record });
    }
    if (path.endsWith("/me"))
      return route.fulfill({
        json: {
          used: entered ? 1 : 0,
          remaining: entered ? 0 : 1,
          latest_record: entered
            ? {
                ...record,
                status: settled ? "won" : "pending",
                prize_name: settled ? "二等" : null,
              }
            : null,
        },
      });
    throw new Error("wrong scheduled endpoint: " + path);
  });
  await installCampaignPage(page, {
    ...campaign,
    mode: "scheduled",
    draw_at: campaign.ends_at,
    miss_weight: 0,
    prizes: campaign.prizes.map((p) => ({ ...p, image_url: "", weight: 0 })),
  });
  await page.goto(`/h5/campaigns/${campaignID}`);
  await expect(page.locator("[data-mode]").first()).toHaveText("定时开奖");
  await expect(page.locator("[data-prizes]")).toContainText("中奖名额");
  await page.locator(".footer [data-participate]").click();
  await expect(page.getByRole("dialog", { name: "报名成功" })).toBeVisible();
  await page.getByRole("button", { name: "收下这份心情" }).click();
  settled = true;
  await expect(
    page.getByRole("dialog", { name: "这份幸运属于你" }),
  ).toBeVisible({ timeout: 8000 });
  await expect(page.locator("[data-state]")).toHaveText("已结束");
  expect(calls).toBe(1);
});
