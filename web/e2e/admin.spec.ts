import { test, expect } from "@playwright/test";

const key = process.env.ADMIN_API_KEY;
test.skip(!key, "Set ADMIN_API_KEY to run against a live server");

test("create, edit, publish, draw, claim, pause and inspect audit records", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByLabel("管理密钥").fill(key!);
  await page.getByRole("button", { name: "进入管理台" }).click();
  await expect(
    page.getByRole("heading", { name: "工作台概览." }),
  ).toBeVisible();
  const name = `E2E 幸运活动 ${Date.now()}`;
  await page.getByRole("button", { name: "创建抽奖活动" }).click();
  await page.getByLabel("活动名称", { exact: true }).fill(name);
  await page.getByLabel("活动说明").fill("端到端验证：草稿、发布、抽奖与核销");
  await page.getByRole("tab", { name: "奖品配置", exact: true }).click();
  await page.getByLabel("奖品 1 名称").fill("E2E 精选礼盒");
  await page.getByLabel("奖品 1 首图 URL").fill("https://example.com/gift.png");
  await page.getByLabel("奖品 1 库存").fill("20");
  await page.getByLabel("奖品 1 权重").fill("100");
  await page.getByLabel("未中奖权重").fill("0");
  await expect(page.getByText("E2E 精选礼盒 100.00%")).toBeVisible();
  await page.getByRole("tab", { name: "活动设置", exact: true }).click();
  // datetime-local uses the browser's timezone.
  const start = new Date(Date.now() - 3600000);
  await page
    .getByLabel("活动开始时间")
    .fill(
      new Date(start.getTime() - start.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16),
    );
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue("");
  await page.getByRole("button", { name: "填入默认模板", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue(/data-campaign-name/);
  await page.getByRole("button", { name: "保存为草稿" }).click();
  await page.getByRole("button", { name, exact: false }).first().click();
  await page.getByRole("button", { name: "编辑草稿" }).click();
  await expect(page.getByLabel("奖品 1 首图 URL")).toHaveValue(
    "https://example.com/gift.png",
  );
  await page.getByLabel("活动说明").fill("端到端验证：编辑成功");
  await page.getByRole("button", { name: "保存为草稿" }).click();
  await page.getByRole("button", { name, exact: false }).first().click();
  const dialog = page.getByRole("dialog");
  const cid = await dialog.locator(".activity-id code").innerText();
  await page.getByRole("button", { name: "发布活动", exact: true }).click();
  await page.getByRole("button", { name: "确认", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const user = `e2e-${Date.now()}`;
  const login = await request.post("/api/auth/dev-login", {
    data: { user_id: user },
  });
  expect(login.ok()).toBeTruthy();
  const identity = await login.json();
  const draw = await request.post(`/api/v1/campaigns/${cid}/draw`, {
    headers: { "Idempotency-Key": "e2e-first" },
  });
  expect(draw.ok()).toBeTruthy();
  const record = await draw.json();
  expect(record.status).toBe("won");
  const retry = await request.post(`/api/v1/campaigns/${cid}/draw`, {
    headers: { "Idempotency-Key": "e2e-first" },
  });
  expect((await retry.json()).id).toBe(record.id);
  await page.getByRole("button", { name, exact: false }).first().click();
  await expect(page.getByRole("dialog").getByText("19 / 20")).toBeVisible();
  await page.getByRole("button", { name: "查看记录", exact: true }).click();
  await expect(page.getByText(identity.id, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "查看与处理", exact: true }).click();
  await page.getByRole("button", { name: "确认领取并核销" }).click();
  await expect(page.getByText("已领取", { exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出本页" }).click();
  expect((await download).suggestedFilename()).toContain(".csv");
  await page.getByRole("button", { name: "抽奖活动 管理" }).click();
  await page.getByRole("button", { name, exact: false }).first().click();
  await page.getByRole("button", { name: "暂停活动", exact: true }).click();
  await page.getByRole("button", { name: "确认", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByRole("button", { name: "操作日志", exact: true }).click();
  await expect(
    page.getByText("暂停活动", { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "工作台概览", exact: true }).click();
  await expect(page.getByRole("heading", { name: "参与趋势" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  await page.getByRole("button", { name: "打开导航" }).click();
  await page.getByRole("button", { name: "抽奖活动 管理" }).click();
  await expect(page.getByRole("heading", { name: "抽奖活动." })).toBeVisible();
  expect(errors).toEqual([]);
});

test("scheduled editor exposes quota instead of misleading probabilities", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("管理密钥").fill(key!);
  await page.getByRole("button", { name: "进入管理台" }).click();
  await page.getByRole("button", { name: "创建抽奖活动" }).click();
  await page
    .getByRole("button", { name: "定时开奖 先报名，到指定时间统一抽取" })
    .click();
  await expect(page.getByLabel("统一开奖时间")).toBeVisible();
  await expect(page.getByLabel("未中奖权重")).toHaveCount(0);
  await page.getByRole("tab", { name: "奖品配置", exact: true }).click();
  await expect(
    page.getByText("每人报名一次；按奖品名额等概率抽取", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "取消", exact: true }).click();
});
