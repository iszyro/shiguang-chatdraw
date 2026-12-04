import { test, expect } from "@playwright/test";

for (const forceMissingAPI of [false, true]) {
  test(`create and add prizes: ${forceMissingAPI ? "randomUUID unavailable" : "native browser APIs"}`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
    });
    await page.addInitScript((forceMissingAPI) => {
      sessionStorage.setItem(
        "shiguang-chatdraw-admin-key",
        "browser-regression-only",
      );
      // Plain HTTP LAN origins do not expose this secure-context-only API.
      // Pin its absence so this regression also runs deterministically on localhost.
      if (forceMissingAPI)
        Object.defineProperty(crypto, "randomUUID", {
          value: undefined,
          configurable: true,
        });
    }, forceMissingAPI);
    await page.route("**/api/admin/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      await route.fulfill({
        json: path.endsWith("/overview")
          ? {
              campaigns: 0,
              active: 0,
              entries: 0,
              winners: 0,
              unclaimed: 0,
              days: [],
            }
          : { items: [], total: 0 },
      });
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "工作台概览." }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "创建抽奖活动", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "创建抽奖活动",
      exact: true,
    });
    await expect(dialog).toBeVisible({ timeout: 2000 });
    await page.getByLabel("奖品 1 名称").fill("兼容性验证奖品");
    await page.getByRole("button", { name: "添加奖品", exact: true }).click();
    await expect(page.getByLabel("奖品 2 名称")).toBeVisible();
    await page.getByRole("button", { name: "删除奖品 1", exact: true }).click();
    await expect(page.getByLabel("奖品 2 名称")).toHaveCount(0);
    await page.getByLabel("奖品 1 名称").fill("删除后仍可编辑");
    await page.getByLabel("活动名称", { exact: true }).fill("首图配置验证");
    await page
      .getByLabel("奖品 1 首图 URL")
      .fill("https://example.com/gift.png");
    const saved = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/admin/campaigns",
    );
    await page.getByRole("button", { name: "保存为草稿", exact: true }).click();
    expect((await saved).postDataJSON().prizes[0]).toMatchObject({
      name: "删除后仍可编辑",
      image_url: "https://example.com/gift.png",
    });
    await expect(
      page.getByRole("heading", { name: "工作台概览." }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
}
