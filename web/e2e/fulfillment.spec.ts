import { test, expect } from "@playwright/test";

const key = process.env.ADMIN_API_KEY;
test.skip(!key, "Set ADMIN_API_KEY to run live fulfillment tests");
for (const method of ["shipping", "online", "onsite"]) {
  test(`winner submission, return, ${method} delivery and private results`, async ({
    page,
    request,
    browser,
  }) => {
    const headers = { Authorization: `Bearer ${key}` };
    const template = await (
      await request.get("/api/admin/templates/default", { headers })
    ).json();
    const created = await request.post("/api/admin/campaigns", {
      headers,
      data: {
        name: `领奖 E2E ${method} ${Date.now()}`,
        description: "领奖流程验证",
        template_html: template.html,
        mode: "instant",
        starts_at: new Date(Date.now() - 3600000).toISOString(),
        ends_at: new Date(Date.now() + 3600000).toISOString(),
        per_user_limit: 1,
        miss_weight: 0,
        prizes: [
          {
            name: "测试礼品",
            stock: 5,
            weight: 1,
            delivery_method: method,
            claim_instructions: "请填写真实领奖资料",
            claim_fields: [
              {
                id: "contact",
                label: "联系邮箱",
                type: "email",
                required: true,
              },
            ],
          },
        ],
      },
    });
    expect(created.ok()).toBeTruthy();
    const campaign = await created.json();
    expect(
      (
        await request.post(`/api/admin/campaigns/${campaign.id}/publish`, {
          headers,
        })
      ).ok(),
    ).toBeTruthy();
    await page.request.post("/api/auth/dev-login", {
      data: { user_id: `claim-${method}-${Date.now()}` },
    });
    await page.goto(`/h5/campaigns/${campaign.id}`);
    await page.getByRole("button", { name: "立即抽奖", exact: true }).click();
    await page.getByRole("button", { name: "查看领奖详情" }).click();
    const form = page.getByRole("dialog", { name: "奖品领奖" });
    await expect(form.getByText("待提交资料", { exact: true })).toBeVisible();
    await form
      .getByLabel("联系邮箱", { exact: true })
      .fill("winner@example.com");
    await form.getByRole("button", { name: "提交领奖资料" }).click();
    const waiting =
      method === "shipping"
        ? "待发货"
        : method === "onsite"
          ? "待领取"
          : "待交付";
    await expect(form.getByText(waiting, { exact: true })).toBeVisible();
    const records = await (
      await page.request.get(`/api/v1/me/records?campaign_id=${campaign.id}`)
    ).json();
    const record = records.items[0];
    await expect(form.getByLabel("获奖记录编号", { exact: true })).toHaveValue(
      record.id,
    );
    const foreign = await browser.newContext();
    const foreignPage = await foreign.newPage();
    await foreignPage.goto("/");
    await foreign.request.post("/api/auth/dev-login", {
      data: { user_id: `foreign-${Date.now()}` },
    });
    expect(
      (await foreign.request.get(`/api/v1/me/records/${record.id}`)).status(),
    ).toBe(404);
    const denied = await foreign.request.post(
      `/api/v1/me/records/${record.id}/claim`,
      { data: { values: { contact: "intruder@example.com" } } },
    );
    expect(denied.status()).toBe(404);
    await foreign.close();
    const admin = await page.context().newPage();
    await admin.goto("/");
    await admin.getByLabel("管理密钥").fill(key!);
    await admin.getByRole("button", { name: "进入管理台" }).click();
    await admin.getByRole("button", { name: "开奖记录", exact: true }).click();
    await admin.getByLabel("搜索用户 ID 或获奖记录编号").fill(record.id);
    await admin
      .getByRole("row")
      .filter({ has: admin.getByText(record.user_id, { exact: true }) })
      .getByRole("button", { name: "查看与处理" })
      .click();
    const panel = admin.getByRole("dialog");
    await expect(
      panel.getByText("winner@example.com", { exact: true }),
    ).toBeVisible();
    await form
      .getByLabel("联系邮箱", { exact: true })
      .fill("unsaved@example.com");
    await panel.getByLabel("退回原因").fill("请确认邮箱");
    await panel.getByRole("button", { name: "退回补充资料" }).click();
    await expect(panel).not.toBeVisible();
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(form.getByText("请补充资料：请确认邮箱")).toBeVisible();
    await expect(form.getByLabel("联系邮箱", { exact: true })).toHaveValue(
      "unsaved@example.com",
    );
    await form
      .getByLabel("联系邮箱", { exact: true })
      .fill("confirmed@example.com");
    await form.getByRole("button", { name: "保存领奖资料" }).click();
    await expect(form.getByText(waiting, { exact: true })).toBeVisible();
    await admin.reload();
    await admin.getByLabel("搜索用户 ID 或获奖记录编号").fill(record.id);
    await admin
      .getByRole("row")
      .filter({ has: admin.getByText(record.user_id, { exact: true }) })
      .getByRole("button", { name: "查看与处理" })
      .click();
    if (method === "shipping") {
      await panel.getByLabel("物流公司").fill("顺丰");
      await panel.getByLabel("物流单号").fill("SF123456");
    }
    if (method === "online")
      await panel
        .getByLabel("交付内容")
        .fill("专属兑换码 CODE-123 https://example.com/redeem");
    // Only the shipping case changes the reviewed version before completion.
    if (method === "shipping") {
      const updated = await page.request.post(
        `/api/v1/me/records/${record.id}/claim`,
        { data: { values: { contact: "latest@example.com" } } },
      );
      expect(updated.ok()).toBeTruthy();
    }
    await panel
      .getByRole("button", {
        name: method === "onsite" ? "确认领取并核销" : "保存交付并完成",
        exact: true,
      })
      .click();
    if (method === "shipping") {
      const confirmation = panel.getByRole("region", { name: "交付核对" });
      await expect(panel.getByRole("alert")).toContainText("已更新");
      await expect(confirmation).toBeVisible();
      await expect(
        confirmation.getByText(`获奖记录编号：${record.id}`),
      ).toBeVisible();
      await expect(
        confirmation.getByText("latest@example.com", { exact: true }),
      ).toBeVisible();
      expect(
        (
          await (
            await page.request.get(`/api/v1/me/records/${record.id}`)
          ).json()
        ).claimed_at,
      ).toBeNull();
      await panel
        .getByRole("button", { name: "确认本次交付", exact: true })
        .click();
    }
    await expect(panel).not.toBeVisible();
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(
      form.getByText(method === "onsite" ? "已领取" : "已完成", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(form.getByLabel("联系邮箱", { exact: true })).toBeDisabled();
    await form.getByRole("button", { name: "关闭", exact: true }).click();
    await page.getByRole("button", { name: "关闭结果", exact: true }).click();
    await page.locator("[data-records]").first().click();
    await page.getByRole("button", { name: "领奖详情", exact: true }).click();
    await expect(
      form.getByText(method === "onsite" ? "已领取" : "已完成", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(form.getByLabel("联系邮箱", { exact: true })).toBeDisabled();
    if (method === "shipping")
      await expect(form.getByText(/SF123456/)).toBeVisible();
    if (method === "online")
      await expect(form.getByText(/CODE-123/)).toBeVisible();
    if (method !== "onsite") {
      await admin
        .getByRole("row")
        .filter({ has: admin.getByText(record.user_id, { exact: true }) })
        .getByRole("button", { name: "查看与处理" })
        .click();
      if (method === "shipping")
        await panel.getByLabel("物流单号").fill("SF-CORRECTED");
      else await panel.getByLabel("交付内容").fill("CODE-CORRECTED");
      await panel.getByRole("button", { name: "保存更正" }).click();
      await expect(panel).not.toBeVisible();
      await admin
        .getByRole("row")
        .filter({ has: admin.getByText(record.user_id, { exact: true }) })
        .getByRole("button", { name: "查看与处理" })
        .click();
      await expect(
        panel.getByText(
          method === "shipping"
            ? "顺丰 / SF123456"
            : "专属兑换码 CODE-123 https://example.com/redeem",
          { exact: true },
        ),
      ).toBeVisible();
    }
    await page.setViewportSize({ width: 375, height: 812 });
    expect(
      await form.evaluate(
        (el) => el.getBoundingClientRect().width <= innerWidth,
      ),
    ).toBeTruthy();
    await admin.close();
  });
}

test("configure prize-specific fields and preserve them in a draft", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("管理密钥").fill(key!);
  await page.getByRole("button", { name: "进入管理台" }).click();
  const name = `字段配置 E2E ${Date.now()}`;
  await page.getByRole("button", { name: "创建抽奖活动" }).click();
  await page.getByLabel("活动名称", { exact: true }).fill(name);
  await page.getByRole("tab", { name: "奖品配置", exact: true }).click();
  await page.getByLabel("奖品 1 名称").fill("快递礼盒");
  const editor = page.locator(".claim-editor").first();
  await editor
    .getByRole("radio", { name: "交付方式：快递", exact: true })
    .check();
  await editor.getByLabel("领奖说明").fill("请填写详细地址");
  await editor
    .getByRole("button", { name: "添加领奖字段", exact: true })
    .click();
  await editor.getByLabel("字段名称").fill("收货地址");
  await editor.getByLabel("字段类型").selectOption("address");
  await editor.getByLabel("填写提示").fill("含门牌号");
  await page.getByRole("button", { name: "添加奖品", exact: true }).click();
  await page.getByLabel("奖品 2 名称").fill("电子券");
  const second = page.locator(".claim-editor").nth(1);
  await second
    .getByRole("radio", { name: "交付方式：线上交付", exact: true })
    .check();
  await second
    .getByRole("button", { name: "添加领奖字段", exact: true })
    .click();
  await second.getByLabel("字段名称").fill("邮箱");
  await second.getByLabel("字段类型").selectOption("email");
  await second.getByLabel("必填").uncheck();
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await page.getByRole("button", { name: "填入默认模板", exact: true }).click();
  await page.getByRole("button", { name: "保存为草稿" }).click();
  await page.getByRole("button", { name, exact: false }).first().click();
  await page.getByRole("button", { name: "编辑草稿" }).click();
  await page.getByRole("tab", { name: "奖品配置", exact: true }).click();
  await expect(
    editor.getByRole("radio", { name: "交付方式：快递", exact: true }),
  ).toBeChecked();
  await expect(editor.getByLabel("字段名称")).toHaveValue("收货地址");
  await expect(editor.getByLabel("字段类型")).toHaveValue("address");
  await expect(editor.getByLabel("填写提示")).toHaveValue("含门牌号");
  await expect(
    second.getByRole("radio", { name: "交付方式：线上交付", exact: true }),
  ).toBeChecked();
  await expect(second.getByLabel("字段名称")).toHaveValue("邮箱");
  await expect(second.getByLabel("必填")).not.toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});
