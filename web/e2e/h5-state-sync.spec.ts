import { expect, test } from "@playwright/test";
import { installCampaignPage } from "./h5-fixture";

const id = "7fcac750-4ade-4184-8700-cc4608e0f444";

for (const signedIn of [false, true]) {
  test(`H5 synchronizes pause, resume and close (signed in: ${signedIn})`, async ({
    page,
  }) => {
    let state = "paused";
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/auth/config")
        return route.fulfill({
          json: { wechat_enabled: false, dev_login_enabled: true },
        });
      if (path === "/api/auth/me")
        return route.fulfill(
          signedIn
            ? {
                json: {
                  id: "sync-user",
                  display_name: "体验用户",
                  provider: "development",
                },
              }
            : { status: 401, json: { error: { message: "请先登录" } } },
        );
      if (path === `/api/v1/campaigns/${id}`)
        return route.fulfill({
          json: {
            id,
            name: "状态同步",
            description: "",
            state,
            mode: "instant",
            starts_at: new Date(Date.now() - 3600000).toISOString(),
            ends_at: new Date(Date.now() + 86400000).toISOString(),
            per_user_limit: 2,
            miss_weight: 1,
            prizes: [{ id: "prize", name: "礼物", stock: 10, weight: 1 }],
            inventory: { prize: 10 },
          },
        });
      if (path.endsWith("/me"))
        return route.fulfill({
          json: { used: 0, remaining: 2, latest_record: null },
        });
      throw new Error(`Unexpected request: ${path}`);
    });
    await installCampaignPage(page, {
      id,
      name: "状态同步",
      mode: "instant",
      state: "active",
      starts_at: new Date(Date.now() - 3600000).toISOString(),
      ends_at: new Date(Date.now() + 86400000).toISOString(),
      per_user_limit: 2,
      miss_weight: 1,
      prizes: [{ id: "prize", name: "礼物", stock: 10, weight: 1 }],
    });
    await page.goto(`/h5/campaigns/${id}`);
    const button = page.locator(".footer [data-participate]");
    await expect(button).toHaveText("活动已暂停");
    await expect(button).toBeDisabled();
    state = "active";
    await expect(button).toHaveText(signedIn ? "立即抽奖" : "登录并参与", {
      timeout: 8000,
    });
    await expect(button).toBeEnabled();
    state = "paused";
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(button).toHaveText("活动已暂停");
    state = "completed";
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
    await expect(page.locator("[data-state]")).toHaveText("已结束");
    await expect(button).toHaveText("查看参与记录");
  });
}

for (const code of ["campaign_closed", "participation_limit"]) {
  test(`H5 refreshes immediately after ${code}`, async ({ page }) => {
    let rejected = false;
    const keys: string[] = [];
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/auth/config")
        return route.fulfill({
          json: { wechat_enabled: false, dev_login_enabled: true },
        });
      if (path === "/api/auth/me")
        return route.fulfill({
          json: {
            id: "sync-user",
            display_name: "体验用户",
            provider: "development",
          },
        });
      if (path === `/api/v1/campaigns/${id}`)
        return route.fulfill({
          json: {
            id,
            name: "状态同步",
            description: "",
            state: rejected && code === "campaign_closed" ? "paused" : "active",
            mode: "instant",
            starts_at: new Date(Date.now() - 3600000).toISOString(),
            ends_at: new Date(Date.now() + 86400000).toISOString(),
            per_user_limit: 2,
            miss_weight: 1,
            prizes: [{ id: "prize", name: "礼物", stock: 10, weight: 1 }],
            inventory: { prize: 10 },
          },
        });
      if (path.endsWith("/me"))
        return route.fulfill({
          json: {
            used: rejected && code === "participation_limit" ? 2 : 0,
            remaining: rejected && code === "participation_limit" ? 0 : 2,
            latest_record: null,
          },
        });
      if (path.endsWith("/draw")) {
        keys.push(route.request().headers()["idempotency-key"]);
        rejected = true;
        return route.fulfill({
          status: 409,
          json: { error: { code, message: "活动状态已变化" } },
        });
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    await installCampaignPage(page, {
      id,
      name: "状态同步",
      mode: "instant",
      state: "active",
      starts_at: new Date(Date.now() - 3600000).toISOString(),
      ends_at: new Date(Date.now() + 86400000).toISOString(),
      per_user_limit: 2,
      miss_weight: 1,
      prizes: [{ id: "prize", name: "礼物", stock: 10, weight: 1 }],
    });
    await page.goto(`/h5/campaigns/${id}`);
    // Stop the periodic poll: only the rejected submission can refresh the UI.
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 100));
    await expect(page.locator("[data-opportunity]")).toHaveText("2");
    const button = page.locator(".footer [data-participate]");
    await button.click();
    await expect(button).toHaveText(
      code === "campaign_closed" ? "活动已暂停" : "查看我的结果",
    );
    if (code === "campaign_closed") await expect(button).toBeDisabled();
    else await expect(page.locator("[data-opportunity]")).toHaveText("0");
    expect(keys).toHaveLength(1);
    expect(
      await page.evaluate(() =>
        sessionStorage.getItem(
          "shiguang-chatdraw-participation:" +
            "7fcac750-4ade-4184-8700-cc4608e0f444:sync-user",
        ),
      ),
    ).toBe(keys[0]);
  });
}
