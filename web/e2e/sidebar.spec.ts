import { test, expect } from "@playwright/test";

test("sidebar collapses, remembers the choice, expands in the editor, and keeps mobile navigation", async ({
  page,
}) => {
  await page.addInitScript(() =>
    sessionStorage.setItem(
      "shiguang-chatdraw-admin-key",
      "sidebar-layout-test",
    ),
  );
  await page.route("**/api/admin/**", (route) =>
    route.fulfill({
      json: route.request().url().endsWith("/overview")
        ? {
            campaigns: 0,
            active: 0,
            entries: 0,
            winners: 0,
            unclaimed: 0,
            days: [],
          }
        : { items: [], total: 0 },
    }),
  );
  await page.goto("/");
  const sidebar = page.locator("#primary-sidebar");
  await expect(sidebar).toHaveCSS("width", "236px");
  await page.getByRole("button", { name: "收起侧边栏", exact: true }).click();
  await expect(sidebar).toHaveCSS("width", "76px");
  expect((await page.locator(".main-shell").boundingBox())!.x).toBe(76);
  await expect(
    page.getByRole("button", { name: "展开侧边栏", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(sidebar).toHaveCSS("width", "76px");
  await page
    .getByRole("button", { name: "抽奖活动 管理", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "抽奖活动." })).toBeVisible();
  await page.getByRole("button", { name: "展开侧边栏", exact: true }).click();
  await expect(sidebar).toHaveCSS("width", "236px");
  expect((await page.locator(".main-shell").boundingBox())!.x).toBe(236);
  await page.getByRole("button", { name: "创建抽奖活动", exact: true }).click();
  await expect(sidebar).toHaveCSS("width", "236px");
  await page.getByRole("button", { name: "收起侧边栏", exact: true }).click();
  await expect(sidebar).toHaveCSS("width", "76px");
  await expect(
    page.getByRole("region", { name: "创建抽奖活动", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "返回活动列表", exact: true }).click();
  await expect(sidebar).toHaveCSS("width", "76px");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".sidebar-toggle")).toBeHidden();
  expect((await page.locator(".main-shell").boundingBox())!.x).toBe(0);
  await page.getByRole("button", { name: "打开导航", exact: true }).click();
  await expect(sidebar).toHaveCSS("width", "236px");
  await page.getByRole("button", { name: "开奖记录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "开奖记录." })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "关闭导航", exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(sidebar).toHaveCSS("width", "76px");
});
