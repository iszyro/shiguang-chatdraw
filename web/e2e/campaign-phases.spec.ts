import { expect, test } from "@playwright/test";

test("admin shows activity phases and filters with the same phase values", async ({
  page,
}) => {
  const phases = [
    "upcoming",
    "ongoing",
    "awaiting_draw",
    "paused",
    "ended",
    "draft",
  ];
  const names = ["未开始", "进行中", "待开奖", "已暂停", "已结束", "草稿"];
  const items = phases.map((phase, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`,
    name: `阶段测试 ${i}`,
    phase,
    state:
      phase === "draft" ? "draft" : phase === "paused" ? "paused" : "active",
    mode: phase === "awaiting_draw" ? "scheduled" : "instant",
    starts_at: new Date(Date.now() - 3600000).toISOString(),
    ends_at: new Date(Date.now() + 3600000).toISOString(),
    draw_at: null,
    per_user_limit: 1,
    miss_weight: 0,
    prizes: [],
    inventory: {},
    entries: 0,
    winners: 0,
    remaining: 0,
  }));
  await page.addInitScript(() =>
    sessionStorage.setItem("shiguang-chatdraw-admin-key", "phase-test"),
  );
  await page.route("**/api/admin/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/overview"))
      return route.fulfill({
        json: {
          campaigns: 6,
          active: 1,
          entries: 0,
          winners: 0,
          unclaimed: 0,
          days: [],
        },
      });
    const phase = url.searchParams.get("status");
    const selected = phase ? items.filter((c) => c.phase === phase) : items;
    return route.fulfill({ json: { items: selected, total: selected.length } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "抽奖活动 管理" }).click();
  for (let i = 0; i < phases.length; i++) {
    await expect(
      page
        .getByRole("row")
        .filter({ hasText: `阶段测试 ${i}` })
        .locator(".badge"),
    ).toHaveText(names[i]);
  }
  for (let i = 0; i < phases.length; i++) {
    await page.getByRole("tab", { name: names[i], exact: true }).click();
    await expect(
      page.getByRole("row").filter({ hasText: "阶段测试" }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("row").filter({ hasText: `阶段测试 ${i}` }),
    ).toBeVisible();
  }
});
