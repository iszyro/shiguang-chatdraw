import { expect, test } from "@playwright/test";

const generated =
  '<!doctype html><html><head><script src="/h5/v1/sdk.js"></script></head><body><h1>{{.Campaign.Name}}</h1><div style="display:flex;overflow:auto;scroll-snap-type:x mandatory">滑动奖品</div></body></html>';

async function openDesign(
  page: import("@playwright/test").Page,
  available = true,
) {
  await page.addInitScript(() =>
    sessionStorage.setItem("shiguang-chatdraw-admin-key", "test-key"),
  );
  await page.route("**/api/admin/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/design/providers"))
      return route.fulfill({
        json: {
          providers: [
            {
              id: "openai",
              name: "OpenAI",
              model: "test-openai",
              models: ["test-openai", "alternate-openai"],
              base_url: "https://api.openai.com/v1",
              enabled: true,
              has_api_key: available,
              available,
            },
            {
              id: "deepseek",
              name: "DeepSeek",
              model: "test-deepseek",
              models: ["test-deepseek", "alternate-deepseek"],
              base_url: "https://api.deepseek.com",
              enabled: true,
              has_api_key: available,
              available,
            },
          ],
        },
      });
    if (path.endsWith("/templates/preview"))
      return route.fulfill({
        json: { html: "<html><head></head><body>预览</body></html>" },
      });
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
  await enterEditor(page);
}

async function enterEditor(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "创建抽奖活动", exact: true }).click();
  await page.getByLabel("活动名称", { exact: true }).fill("冬日好礼");
  await page.getByRole("tab", { name: "奖品配置", exact: true }).click();
  await page.getByLabel("奖品 1 名称").fill("咖啡券");
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await expect(page.locator(".chat-design")).toBeVisible();
}

function stream(events: object[]) {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
}

test("design shows steps, automatically fills templates, continues with context and supports undo", async ({
  page,
}) => {
  await openDesign(page);
  const requests: any[] = [];
  await page.route("**/api/admin/templates/design", async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      contentType: "text/event-stream; charset=utf-8",
      body: stream([
        {
          type: "tip",
          step: "activity_type",
          message: "正在查看活动类型 · 即时抽奖",
        },
        { type: "tip", step: "prizes", message: "正在查看奖品 · 共 1 项" },
        { type: "tip", step: "generate", message: "正在生成页面模板" },
        { type: "tip", step: "validate", message: "正在校验模板与预览兼容性" },
        { type: "result", html: generated, message: "已改为滑动奖品卡片" },
      ]),
    });
  });
  await page
    .getByRole("button", { name: "选择供应商和模型", exact: true })
    .click();
  await page
    .getByRole("button", { name: "DeepSeek alternate-deepseek", exact: true })
    .click();
  await page.getByLabel("设计要求").fill("奖品改为横向滑动卡片");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.getByText("已完成 · 正在查看奖品 · 共 1 项", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("模板 HTML")).toHaveValue(generated);
  expect(requests[0]).toMatchObject({
    provider: "deepseek",
    model: "alternate-deepseek",
    campaign: {
      name: "冬日好礼",
      mode: "instant",
      prizes: [{ name: "咖啡券" }],
    },
    history: [],
  });
  await expect(page.getByLabel("模板 HTML")).toHaveValue(generated);
  await page.getByLabel("设计要求").fill("标题放大");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.getByText("已改为滑动奖品卡片", { exact: true }),
  ).toHaveCount(2);
  expect(requests[1].history).toEqual([
    { role: "user", content: "奖品改为横向滑动卡片" },
    { role: "assistant", content: "已改为滑动奖品卡片" },
  ]);
  expect(requests[1].campaign.template_html).toBe(generated);
  await page.getByRole("button", { name: "撤销模板替换", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue(generated);
});

test("failed or interrupted design preserves source and can retry", async ({
  page,
}) => {
  await openDesign(page);
  const original = "<html><head></head><body>原模板</body></html>";
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  await page.getByLabel("模板 HTML").fill(original);
  let count = 0;
  await page.route("**/api/admin/templates/design", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body:
        ++count === 1
          ? stream([
              { type: "tip", step: "generate", message: "正在生成页面模板" },
              { type: "error", message: "模型暂不可用" },
            ])
          : stream([
              { type: "tip", step: "generate", message: "正在生成页面模板" },
            ]),
    }),
  );
  await page.getByLabel("设计要求").fill("美化奖品");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByText("模型暂不可用", { exact: true })).toBeVisible();
  await expect(page.getByLabel("模板 HTML")).toHaveValue(original);
  await expect(page.getByLabel("设计要求")).toHaveValue("美化奖品");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.getByText("生成连接已中断，请重试", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "应用生成模板", exact: true }),
  ).toHaveCount(0);
});

test("unconfigured providers disable generation", async ({ page }) => {
  await openDesign(page, false);
  await expect(
    page.getByText(
      "暂无可用模型，请先在「设置 → AI 供应商与模型」中完成配置。",
      { exact: true },
    ),
  ).toBeVisible();
  await page.getByLabel("设计要求").fill("设计一个滑动模板");
  await expect(
    page.getByRole("button", { name: "发送消息", exact: true }),
  ).toBeDisabled();
});

test("cancel keeps source and allows a fresh request", async ({ page }) => {
  await openDesign(page);
  let started = false;
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/admin/templates/design", async (route) => {
    started = true;
    await pending;
    await route
      .fulfill({
        contentType: "text/event-stream",
        body: stream([
          { type: "result", html: generated, message: "不应应用此结果" },
        ]),
      })
      .catch(() => {});
  });
  await page.getByLabel("设计要求").fill("改为卡片");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(() => started).toBe(true);
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await expect(
    page.getByText("已停止生成，可以修改要求后重试。", { exact: true }),
  ).toBeVisible();
  release();
  await expect(page.getByLabel("模板 HTML")).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "应用生成模板", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "发送消息", exact: true }),
  ).toBeEnabled();
});

test("design panel fits a narrow viewport and leaves the editor usable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openDesign(page);
  await page.getByLabel("设计要求").fill("奖品横向滑动");
  await expect(
    page.getByRole("button", { name: "发送消息", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("tab", { name: "模板", exact: true }).click();
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  await page
    .getByLabel("模板 HTML")
    .fill("<html><head></head><body>可编辑</body></html>");
  expect(
    (await page.getByLabel("模板 HTML").boundingBox())!.height,
  ).toBeGreaterThan(60);
});

test("configure a provider in the frontend, keep keys private and select a saved model", async ({
  page,
}) => {
  await openDesign(page, false);
  let providers = [
    {
      id: "openai",
      name: "OpenAI",
      model: "test-openai",
      models: ["test-openai"],
      base_url: "https://api.openai.com/v1",
      enabled: true,
      has_api_key: false,
      available: false,
    },
    {
      id: "deepseek",
      name: "DeepSeek",
      model: "test-deepseek",
      models: ["test-deepseek"],
      base_url: "https://api.deepseek.com",
      enabled: true,
      has_api_key: false,
      available: false,
    },
  ];
  const updates: any[] = [];
  await page.route("**/api/admin/templates/design/providers", (route) =>
    route.fulfill({ json: { providers } }),
  );
  await page.route("**/api/admin/templates/design/providers/*", (route) => {
    const update = route.request().postDataJSON();
    updates.push(update);
    const id = new URL(route.request().url()).pathname.split("/").at(-1);
    providers = providers.map((p) =>
      p.id === id
        ? {
            ...p,
            base_url: update.base_url,
            models: update.models,
            model: update.default_model,
            enabled: update.enabled,
            has_api_key: update.clear_api_key
              ? false
              : !!update.api_key || p.has_api_key,
            available:
              update.enabled &&
              !update.clear_api_key &&
              (!!update.api_key || p.has_api_key),
          }
        : p,
    );
    return route.fulfill({ json: { providers } });
  });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "配置 DeepSeek", exact: true }).click();
  await page.getByLabel("供应商接口地址").fill("https://compatible.example/v1");
  await page
    .getByLabel("供应商 API Key", { exact: true })
    .fill("private-test-key");
  await page.getByLabel("供应商模型列表").fill("custom-default\ncustom-fast");
  await page
    .getByRole("button", { name: "供应商默认模型", exact: true })
    .click();
  await page
    .getByRole("button", { name: "DeepSeek custom-default", exact: true })
    .click();
  await page
    .getByRole("button", { name: "保存供应商配置", exact: true })
    .click();
  await expect(
    page.getByText("供应商配置已保存，立即生效。", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("供应商 API Key", { exact: true })).toHaveValue(
    "",
  );
  expect(updates[0]).toMatchObject({
    api_key: "private-test-key",
    models: ["custom-default", "custom-fast"],
    default_model: "custom-default",
  });
  const browserStorage = await page.evaluate(() =>
    JSON.stringify({ ...localStorage, ...sessionStorage }),
  );
  expect(browserStorage).not.toContain("private-test-key");
  // Saving another field leaves the existing key in place.
  await page
    .getByRole("button", { name: "保存供应商配置", exact: true })
    .click();
  await expect.poll(() => updates.length).toBe(2);
  expect(updates[1].api_key).toBe("");
  await expect(
    page.getByLabel("供应商 API Key", { exact: true }),
  ).toHaveAttribute("placeholder", "留空保留现有密钥");
  let designRequest: any;
  await page.route("**/api/admin/templates/design", (route) => {
    designRequest = route.request().postDataJSON();
    return route.fulfill({
      contentType: "text/event-stream",
      body: stream([
        { type: "result", html: generated, message: "新模型生成" },
      ]),
    });
  });
  await enterEditor(page);
  await expect(
    page.getByRole("button", { name: "选择供应商和模型", exact: true }),
  ).toContainText("DeepSeek");
  await page
    .getByRole("button", { name: "选择供应商和模型", exact: true })
    .click();
  await page
    .getByRole("button", { name: "DeepSeek custom-fast", exact: true })
    .click();
  await expect(page.getByLabel("供应商 API Key", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "供应商设置", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("设计要求").fill("滑动奖品卡片");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue(generated);
  expect(designRequest).toMatchObject({
    provider: "deepseek",
    model: "custom-fast",
  });
  expect(designRequest.api_key).toBeUndefined();
  // Reopening settings reads the saved state; clearing the key makes it unavailable.
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "配置 DeepSeek", exact: true }).click();
  await expect(page.getByLabel("供应商接口地址")).toHaveValue(
    "https://compatible.example/v1",
  );
  await page.getByLabel("清除已保存的密钥", { exact: true }).check();
  await page
    .getByRole("button", { name: "保存供应商配置", exact: true })
    .click();
  await expect.poll(() => updates.length).toBe(3);
  expect(updates[2].clear_api_key).toBe(true);
  await enterEditor(page);
  await expect(
    page.getByRole("button", { name: "选择供应商和模型", exact: true }),
  ).toContainText("选择模型");
});

test("chat composer supports multiline messages and ignores IME confirmation", async ({
  page,
}) => {
  await openDesign(page);
  let requests = 0;
  let sent = "";
  await page.route("**/api/admin/templates/design", (route) => {
    requests++;
    sent = route.request().postDataJSON().prompt;
    return route.fulfill({
      contentType: "text/event-stream",
      body: stream([
        { type: "result", html: generated, message: "布局已修改" },
      ]),
    });
  });
  const input = page.getByLabel("设计要求");
  await input.fill("调整布局");
  await input.press("Shift+Enter");
  await input.pressSequentially("保留奖品");
  await expect(input).toHaveValue("调整布局\n保留奖品");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  expect(requests).toBe(0);
  await input.press("Enter");
  await expect.poll(() => requests).toBe(1);
  expect(sent).toBe("调整布局\n保留奖品");
  await expect(page.getByLabel("模板 HTML")).toHaveValue(generated);
  await expect(input).toHaveValue("");
});

test("model picker searches providers, supports keyboard selection, and fits mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openDesign(page);
  const trigger = page.getByRole("button", {
    name: "选择供应商和模型",
    exact: true,
  });
  await trigger.click();
  const picker = page.getByRole("dialog", { name: "模型选择", exact: true });
  const box = (await picker.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await page.getByLabel("搜索模型").fill("alternate-deepseek");
  await expect(
    page.getByRole("button", {
      name: "DeepSeek alternate-deepseek",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "OpenAI test-openai", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("搜索模型").press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);
  await expect(trigger).toContainText("alternate-deepseek");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByLabel("搜索模型").fill("no-such-model");
  await expect(
    page.getByText("没有找到匹配的模型", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("chat owns the left workspace while source and preview share the right", async ({
  page,
}) => {
  await openDesign(page);
  const chat = page.locator(".template-chat-panel");
  await expect(chat.getByLabel("模板 HTML")).toHaveCount(0);
  await expect(
    page
      .locator(".template-artifact-panel")
      .getByRole("tab", { name: "预览", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  const source = "<html><head></head><body>切换保留内容</body></html>";
  await page.getByLabel("设计要求").fill("保留这段设计要求");
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  await page.getByLabel("模板 HTML").fill(source);
  await expect(chat.getByLabel("设计要求")).toHaveValue("保留这段设计要求");
  await page.getByRole("tab", { name: "预览", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toBeHidden();
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue(source);
  const panel = (await chat.boundingBox())!;
  const content = (await chat.locator(".chat-design").boundingBox())!;
  expect(Math.abs(panel.height - content.height)).toBeLessThan(2);
});

test("test connection uses unsaved settings and shows success and failure", async ({
  page,
}) => {
  await openDesign(page);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  let saves = 0;
  await page.route(
    "**/api/admin/templates/design/providers/openai",
    (route) => {
      saves++;
      return route.fulfill({ json: { providers: [] } });
    },
  );
  let count = 0;
  let payload: any;
  await page.route(
    "**/api/admin/templates/design/providers/openai/healthz",
    (route) => {
      payload = route.request().postDataJSON();
      return ++count === 1
        ? route.fulfill({
            json: {
              ok: true,
              latency_ms: 125,
              message: "连接成功，模型调用正常",
            },
          })
        : route.fulfill({
            status: 502,
            json: {
              error: {
                message: "连接测试失败，请检查接口地址、API Key 和默认模型",
              },
            },
          });
    },
  );
  await page.getByLabel("供应商接口地址").fill("https://draft.example/v1");
  await page.getByLabel("供应商 API Key", { exact: true }).fill("draft-key");
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(
    page.getByText("连接成功，模型调用正常 · 125 ms", { exact: true }),
  ).toBeVisible();
  expect(payload).toMatchObject({
    base_url: "https://draft.example/v1",
    api_key: "draft-key",
    default_model: "test-openai",
  });
  expect(saves).toBe(0);
  await page.getByLabel("供应商接口地址").fill("https://different.example/v1");
  await expect(
    page.getByText("连接成功，模型调用正常 · 125 ms", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "测试连接", exact: true }).click();
  await expect(
    page.getByText("连接测试失败，请检查接口地址、API Key 和默认模型", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByLabel("供应商 API Key", { exact: true })).toHaveValue(
    "draft-key",
  );
  expect(saves).toBe(0);
});

test("discussion replies without generation steps and carries context into explicit generation", async ({
  page,
}) => {
  await openDesign(page);
  const requests: any[] = [];
  await page.route("**/api/admin/templates/design", async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      contentType: "text/event-stream",
      body: stream(
        requests.length === 1
          ? [{ type: "reply", message: "建议用蓝色主色和暖色参与按钮。" }]
          : [
              { type: "tip", step: "generate", message: "正在生成页面模板" },
              { type: "result", html: generated, message: "已按讨论方案生成" },
            ],
      ),
    });
  });
  await page.getByLabel("设计要求").fill("配色有什么建议？先不要生成");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.getByText("建议用蓝色主色和暖色参与按钮。", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("设计进度")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "应用生成模板", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("模板 HTML")).toHaveValue("");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByLabel("设计要求").fill("按刚才方案生成页面");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue(generated);
  expect(requests[1].history).toEqual([
    { role: "user", content: "配色有什么建议？先不要生成" },
    { role: "assistant", content: "建议用蓝色主色和暖色参与按钮。" },
  ]);
});

test("generation uses inline small tips without status cards or counters", async ({
  page,
}) => {
  await openDesign(page);
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (!String(input).endsWith("/templates/design"))
        return original(input, init);
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(controller) {
          (window as any).sendDesignEvent = (event: object) => {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
            );
            if (["result", "error"].includes((event as any).type))
              controller.close();
          };
          init?.signal?.addEventListener("abort", () =>
            controller.error(new DOMException("Aborted", "AbortError")),
          );
        },
      });
      return new Response(body, {
        headers: { "Content-Type": "text/event-stream" },
      });
    };
  });
  const send = (event: object) =>
    page.evaluate((value) => (window as any).sendDesignEvent(value), event);
  await page.getByLabel("设计要求").fill("生成一个蓝色活动页面");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.getByText("正在回复…", { exact: true })).toBeVisible();
  await send({
    type: "tip",
    step: "activity_type",
    message: "正在查看活动类型 · 即时抽奖",
  });
  await expect(page.getByLabel("设计进度")).toContainText(
    "进行中 · 正在查看活动类型 · 即时抽奖",
  );
  await send({
    type: "tip",
    step: "prizes",
    message: "正在查看奖品 · 共 1 项",
  });
  await send({
    type: "tip",
    step: "template",
    message: "正在查看当前模板与设计要求",
  });
  await send({ type: "tip", step: "generate", message: "正在生成页面模板" });
  const tips = page.getByLabel("设计进度");
  await expect(tips.locator("li")).toHaveCount(4);
  await expect(tips.locator('[data-active="true"]')).toHaveText(
    "进行中 · 正在生成页面模板",
  );
  await expect(tips.locator("li").first()).toHaveText(
    "已完成 · 正在查看活动类型 · 即时抽奖",
  );
  await send({ type: "progress", step: "generate", characters: 1280 });
  await expect(page.getByRole("timer")).toHaveCount(0);
  await expect(page.locator(".design-progress")).toHaveCount(0);
  await expect(page.getByText(/已接收.*字符/)).toHaveCount(0);
  await expect(tips.locator("li").last()).toHaveCSS("font-size", "12px");
  await expect(
    page.getByRole("button", { name: "应用生成模板", exact: true }),
  ).toHaveCount(0);
  await page.screenshot({
    path: "/tmp/chatdraw-inline-tips.png",
    fullPage: true,
  });
  await send({
    type: "tip",
    step: "validate",
    message: "正在校验模板与预览兼容性",
  });
  await expect(tips.locator('[data-active="true"]')).toContainText(
    "正在校验模板与预览兼容性",
  );
  await send({ type: "result", html: generated, message: "蓝色页面已生成" });
  await expect(tips.locator('[data-active="true"]')).toHaveCount(0);
  await expect(tips.locator("li").last()).toHaveText(
    "已完成 · 正在校验模板与预览兼容性",
  );
  await expect(page.getByLabel("模板 HTML")).toHaveValue(generated);
});

async function controlledTask(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    (window as any).designStarts = [];
    window.fetch = async (input, init) => {
      if (!String(input).endsWith("/templates/design"))
        return original(input, init);
      const request = JSON.parse(String(init?.body));
      (window as any).designStarts.push(request);
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          start(controller) {
            (window as any).sendTaskEvent = (event: object) => {
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
              );
              if (["result", "error"].includes((event as any).type))
                controller.close();
            };
            init?.signal?.addEventListener("abort", () =>
              controller.error(new DOMException("Aborted", "AbortError")),
            );
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    };
  });
  return (event: object) =>
    page.evaluate((value) => (window as any).sendTaskEvent(value), event);
}

test("steering keeps one task, original requirements, input focus and drafts", async ({
  page,
}) => {
  await openDesign(page);
  const send = await controlledTask(page);
  const additions: any[] = [];
  await page.route("**/api/admin/templates/design/*/messages", (route) => {
    additions.push({
      url: route.request().url(),
      ...route.request().postDataJSON(),
    });
    return route.fulfill({ status: 202, json: { accepted: true } });
  });
  const input = page.getByLabel("设计要求");
  const composer = page.locator(".chat-design-composer");
  await input.fill("生成蓝色活动页面");
  await input.blur();
  const border = await composer.evaluate(
    (el) => getComputedStyle(el).borderColor,
  );
  const shadow = await composer.evaluate(
    (el) => getComputedStyle(el).boxShadow,
  );
  await input.focus();
  await expect(composer).toHaveCSS("border-color", border);
  await expect(composer).toHaveCSS("box-shadow", shadow);
  await input.press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toBeEditable();
  await input.fill("按钮用红色，保留原来蓝色主题");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(input).toBeFocused();
  // Supplemental messages wait for the same task to be ready.
  expect(additions).toHaveLength(0);
  const task = await page.evaluate(() => (window as any).designStarts[0]);
  await send({ type: "ready", task_id: task.task_id });
  await expect.poll(() => additions.length).toBe(1);
  expect(additions[0].url).toContain(`/design/${task.task_id}/messages`);
  expect(additions[0].prompt).toBe("按钮用红色，保留原来蓝色主题");
  await send({
    type: "tip",
    step: "steer",
    message: "已收到补充想法，正在调整当前设计",
  });
  await input.fill("奖品卡片也加圆角");
  await input.press("Enter");
  await expect.poll(() => additions.length).toBe(2);
  await expect(input).toBeFocused();
  await input.fill("还没发送的新想法");
  await send({
    type: "result",
    html: generated,
    message: "已合并补充想法完成页面",
  });
  await expect(page.getByLabel("模板 HTML")).toHaveValue(generated);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("还没发送的新想法");
  expect(await page.evaluate(() => (window as any).designStarts.length)).toBe(
    1,
  );
  await expect(
    page.locator('.chat-design-message[data-role="user"]'),
  ).toHaveCount(3);
  await page.getByRole("button", { name: "撤销模板替换", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue("");
});

test("automatic fill preserves manual changes made during generation", async ({
  page,
}) => {
  await openDesign(page);
  const send = await controlledTask(page);
  await page.getByLabel("设计要求").fill("生成蓝色页面");
  await page.getByLabel("设计要求").press("Enter");
  await expect(page.getByText("正在回复…", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  const manual = "<html><head></head><body>手动修改</body></html>";
  await page.getByLabel("模板 HTML").fill(manual);
  await send({ type: "result", html: generated, message: "页面已生成" });
  await expect(page.getByRole("alert")).toContainText("本次生成未自动填入");
  await expect(page.getByLabel("模板 HTML")).toHaveValue(manual);
});

test("stopping generation preserves the new unsent draft", async ({ page }) => {
  await openDesign(page);
  await controlledTask(page);
  const input = page.getByLabel("设计要求");
  await input.fill("生成蓝色页面");
  await input.press("Enter");
  await expect(input).toBeEditable();
  await input.fill("输入中的新想法");
  await page.getByRole("button", { name: "停止生成", exact: true }).click();
  await expect(
    page.getByText("已停止生成，可以修改要求后重试。", { exact: true }),
  ).toBeVisible();
  await expect(input).toHaveValue("输入中的新想法");
  await expect(input).toBeFocused();
});

async function prepareTemporaryPreview(page: import("@playwright/test").Page) {
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  await page.getByLabel("模板 HTML").fill(generated);
  await page.getByRole("tab", { name: "预览", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "手机预览", exact: true }),
  ).toBeEnabled();
}

test("temporary preview shows a local QR code and copyable snapshot link without saving", async ({
  page,
}) => {
  await openDesign(page);
  const requests: any[] = [];
  const publicHeaders: any[] = [];
  const saved: string[] = [];
  await page.route("**/api/admin/campaigns", (route) => {
    saved.push(route.request().method());
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/admin/templates/preview-links", (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({
      status: 201,
      json: {
        url: `/api/previews/snapshot-${requests.length}`,
        expires_at: new Date(Date.now() + 3600000).toISOString(),
      },
    });
  });
  await page.context().route("**/api/previews/*", (route) => {
    publicHeaders.push(route.request().headers());
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: "<h1>冬日好礼临时预览</h1>",
    });
  });
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as any).copiedPreview = text;
        },
      },
    }),
  );
  await expect(
    page.getByRole("button", { name: "手机预览", exact: true }),
  ).toBeDisabled();
  await prepareTemporaryPreview(page);
  await page.getByLabel("模拟活动状态").selectOption("paused");
  await page.getByRole("button", { name: "手机预览", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "临时预览", exact: true });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("img", { name: "临时预览二维码", exact: true }),
  ).toBeVisible();
  const expectedURL = new URL("/api/previews/snapshot-1", page.url()).href;
  await expect(dialog.getByLabel("临时预览链接", { exact: true })).toHaveValue(
    expectedURL,
  );
  expect(requests[0]).toMatchObject({
    phase: "paused",
    result: "won",
    campaign: { name: "冬日好礼", template_html: generated },
  });
  await dialog.getByRole("button", { name: "复制链接", exact: true }).click();
  expect(await page.evaluate(() => (window as any).copiedPreview)).toBe(
    expectedURL,
  );
  await expect(dialog.getByText("链接已复制", { exact: true })).toBeVisible();
  const popupReady = page.waitForEvent("popup");
  await dialog.getByRole("link", { name: "打开预览", exact: true }).click();
  const popup = await popupReady;
  await expect(
    popup.getByRole("heading", { name: "冬日好礼临时预览" }),
  ).toBeVisible();
  expect(publicHeaders[0].authorization).toBeUndefined();
  await popup.close();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "手机预览", exact: true }),
  ).toBeFocused();
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  const updated = generated.replace("滑动奖品", "最新奖品");
  await page.getByLabel("模板 HTML").fill(updated);
  await page.getByRole("tab", { name: "预览", exact: true }).click();
  await page.getByRole("button", { name: "手机预览", exact: true }).click();
  await expect(dialog.getByLabel("临时预览链接", { exact: true })).toHaveValue(
    new URL("/api/previews/snapshot-2", page.url()).href,
  );
  expect(requests[1].campaign.template_html).toBe(updated);
  expect(saved).toHaveLength(0);
});

test("temporary preview supports retry, expiry, and regeneration on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openDesign(page);
  await page.getByRole("tab", { name: "模板", exact: true }).click();
  await prepareTemporaryPreview(page);
  await page.clock.install();
  let count = 0;
  await page.route("**/api/admin/templates/preview-links", async (route) => {
    if (++count === 1)
      return route.fulfill({
        status: 503,
        json: { error: { message: "临时预览生成失败" } },
      });
    const now = await page.evaluate(() => Date.now());
    return route.fulfill({
      status: 201,
      json: {
        url: `/api/previews/mobile-${count}`,
        expires_at: new Date(now + 3600000).toISOString(),
      },
    });
  });
  await page.getByRole("button", { name: "手机预览", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "临时预览", exact: true });
  await expect(dialog.getByRole("alert")).toHaveText("临时预览生成失败");
  await dialog.getByRole("button", { name: "重试", exact: true }).click();
  await expect(
    dialog.getByRole("img", { name: "临时预览二维码", exact: true }),
  ).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.screenshot({
    path: "/tmp/chatdraw-temporary-preview-mobile.png",
    fullPage: true,
  });
  await page.clock.fastForward(3600010);
  await expect(
    dialog.getByText("链接已过期，请重新生成。", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("img", { name: "临时预览二维码", exact: true }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "重新生成", exact: true }).click();
  await expect(dialog.getByLabel("临时预览链接", { exact: true })).toHaveValue(
    new URL("/api/previews/mobile-3", page.url()).href,
  );
});
