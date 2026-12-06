import { test, expect } from "@playwright/test";

test("claim status filter supports pointer, keyboard, escape and narrow screens", async ({
  page,
}) => {
  const now = new Date().toISOString();
  const records = ["awaiting_submission", "awaiting_delivery", "completed"].map(
    (state, index) => ({
      id: `record-${index}`,
      campaign_id: "campaign",
      campaign_name: "冬日心意",
      user_id: `winner-${index}`,
      status: "won",
      prize_name: "精选礼盒",
      prize_id: "prize",
      created_at: now,
      claimed_at: state === "completed" ? now : null,
      fulfillment_status: state,
      fulfillment: { revision: 0 },
      fulfillment_prize: { delivery_method: "shipping" },
    }),
  );
  await page.addInitScript(() =>
    sessionStorage.setItem("shiguang-chatdraw-admin-key", "ui-test"),
  );
  await page.route("**/api/admin/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/records")) {
      const state = url.searchParams.get("fulfillment_status");
      const items = state
        ? records.filter((r) => r.fulfillment_status === state)
        : records;
      return route.fulfill({ json: { items, total: items.length } });
    }
    return route.fulfill({ json: { items: [], total: 0 } });
  });
  await page.goto("/#records");
  const picker = page.getByRole("combobox", { name: "领奖状态", exact: true });
  await expect(page.getByRole("button", { name: "查看与处理" })).toHaveCount(3);
  await picker.click();
  await page.getByRole("option", { name: "待交付", exact: true }).click();
  await expect(page.getByRole("button", { name: "查看与处理" })).toHaveCount(1);
  await expect(page.getByText("待发货", { exact: true })).toBeVisible();
  await picker.press("ArrowDown");
  await picker.press("Home");
  await picker.press("ArrowDown");
  await picker.press("Enter");
  await expect(picker).toHaveText("待提交资料");
  await expect(page.getByText("winner-0", { exact: true })).toBeVisible();
  await picker.click();
  await picker.press("Escape");
  await expect(page.getByRole("listbox")).not.toBeVisible();
  await expect(picker).toBeFocused();
  await picker.click();
  await page.getByRole("heading", { name: "开奖记录." }).click();
  await expect(page.getByRole("listbox")).not.toBeVisible();
  await page.setViewportSize({ width: 320, height: 640 });
  await picker.click();
  const bounds = await page.getByRole("listbox").boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});
