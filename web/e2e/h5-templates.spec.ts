import { test, expect } from "@playwright/test";

const key = process.env.ADMIN_API_KEY;
test.skip(
  !key,
  "Set ADMIN_API_KEY to test template publication against a live server",
);

test("template editor starts empty and previews default interactions without live requests", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1400 });
  const errors: string[] = [];
  const liveRequests: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (/\/api\/(auth|v1)\//.test(r.url())) liveRequests.push(r.url());
  });
  await page.addInitScript((key) => {
    if (window === window.top)
      sessionStorage.setItem("shiguang-chatdraw-admin-key", key);
  }, key!);
  await page.goto("/");
  await page.getByRole("button", { name: "创建抽奖活动", exact: true }).click();
  await page.getByLabel("活动名称", { exact: true }).fill("模拟预览验证");
  await page.getByRole("tab", { name: "奖品配置", exact: true }).click();
  await page.getByLabel("奖品 1 名称").fill("预览礼盒");
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue("");
  await page.getByRole("button", { name: "填入默认模板", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue(
    /\{\{\.Campaign.Name\}\}/,
  );
  const preview = page.frameLocator('iframe[title="H5 模拟预览"]');
  await expect(preview.locator("[data-campaign-name]")).toHaveText(
    "模拟预览验证",
  );
  await preview.locator(".footer [data-participate]").press("Enter");
  await expect(
    preview.getByRole("dialog", { name: "先认识一下你" }),
  ).toBeVisible();
  await preview.getByRole("button", { name: "使用体验账号登录" }).click();
  await expect(
    preview.getByRole("dialog", { name: "先认识一下你" }),
  ).toBeHidden();
  await preview.locator(".footer [data-participate]").press("Enter");
  await expect(
    preview.getByRole("dialog", { name: "这份幸运属于你" }),
  ).toBeVisible();
  await expect(preview.locator("[data-result-copy]")).toContainText("预览礼盒");
  await preview.getByRole("button", { name: "收下这份心情" }).click();
  await preview.getByRole("button", { name: "我的参与记录" }).click();
  await expect(preview.locator("[data-record-list]")).toContainText("预览礼盒");
  await page.getByLabel("模拟抽奖结果").selectOption("lost");
  await expect(preview.locator(".footer [data-participate]")).toHaveText(
    "登录并参与",
  );
  await preview.locator(".footer [data-participate]").press("Enter");
  await preview.getByRole("button", { name: "使用体验账号登录" }).click();
  await expect(
    preview.getByRole("dialog", { name: "先认识一下你" }),
  ).toBeHidden();
  await preview.locator(".footer [data-participate]").press("Enter");
  await expect(
    preview.getByRole("dialog", { name: "谢谢你的参与" }),
  ).toBeVisible();
  await preview.getByRole("button", { name: "收下这份心情" }).click();
  await page.getByLabel("模拟活动状态").selectOption("paused");
  await expect(preview.locator(".footer [data-participate]")).toHaveText(
    "活动已暂停",
  );
  await expect(preview.locator(".footer [data-participate]")).toBeDisabled();
  await page.getByRole("tab", { name: "活动设置", exact: true }).click();
  await page
    .getByRole("button", { name: "定时开奖 先报名，到指定时间统一抽取" })
    .click();
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await page.getByLabel("模拟活动状态").selectOption("active");
  await expect(preview.locator(".footer [data-participate]")).toHaveText(
    "登录并参与",
  );
  await preview.locator(".footer [data-participate]").press("Enter");
  await preview.getByRole("button", { name: "使用体验账号登录" }).click();
  await expect(
    preview.getByRole("dialog", { name: "先认识一下你" }),
  ).toBeHidden();
  await preview.locator(".footer [data-participate]").press("Enter");
  await expect(preview.getByRole("dialog", { name: "报名成功" })).toBeVisible();
  expect(liveRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test("custom HTML publishes once, runs the SDK, and retains static content across live updates", async ({
  page,
  request,
}) => {
  const headers = { Authorization: `Bearer ${key}` };
  const source = `<!doctype html><html><head><meta charset="UTF-8"><script src="/h5/v1/sdk.js"></script><title>{{.Campaign.Name}}</title><style>body{background:rgb(220,240,255)}</style></head><body>
    <h1>{{.Campaign.Name}}</h1><ul>{{range .Campaign.Prizes}}<li>{{.Name}}</li>{{end}}</ul>
    <button id="login">自定义登录</button><button id="draw">自定义抽奖</button><output id="result"></output><output id="state"></output>
    <script>
    ChatDraw.subscribe(s => document.getElementById('state').textContent=s.campaign.state);
    document.getElementById('login').onclick=async()=>{await ChatDraw.login('custom-template-test');document.getElementById('result').textContent='已登录'};
    document.getElementById('draw').onclick=async()=>{const r=await ChatDraw.participate();document.getElementById('result').textContent=r.status+':'+r.prize_name};
    </script></body></html>`;
  const input = {
    name: `自定义模板 ${Date.now()}`,
    description: "固定说明",
    mode: "instant",
    starts_at: new Date(Date.now() - 3600000).toISOString(),
    ends_at: new Date(Date.now() + 86400000).toISOString(),
    per_user_limit: 2,
    miss_weight: 0,
    prizes: [{ name: "静态奖品", stock: 20, weight: 1 }],
    template_html: "",
  };
  const saved = await request.post("/api/admin/campaigns", {
    headers,
    data: input,
  });
  expect(saved.status()).toBe(201);
  const c = await saved.json();
  const path = `/api/admin/campaigns/${c.id}`;
  expect((await request.post(`${path}/publish`, { headers })).status()).toBe(
    400,
  );
  expect((await request.get(`/h5/campaigns/${c.id}`)).status()).toBe(404);
  expect(
    (
      await request.put(path, {
        headers,
        data: { ...input, template_html: source },
      })
    ).status(),
  ).toBe(200);
  expect((await request.post(`${path}/publish`, { headers })).status()).toBe(
    200,
  );
  const response = await request.get(`/h5/campaigns/${c.id}`);
  const html = await response.text();
  expect(html).toContain(`<h1>${input.name}</h1>`);
  expect(html).toContain("<li>静态奖品</li>");
  expect(html).not.toContain("{{");
  expect(
    (
      await request.put(path, {
        headers,
        data: { ...input, template_html: source },
      })
    ).status(),
  ).toBe(409);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`/h5/campaigns/${c.id}`);
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(220, 240, 255)",
  );
  await page.getByRole("button", { name: "自定义登录" }).click();
  await expect(page.locator("#result")).toHaveText("已登录");
  await page.getByRole("button", { name: "自定义抽奖" }).click();
  await expect(page.locator("#result")).toHaveText("won:静态奖品");
  const concurrent = await page.evaluate(async () => {
    const sdk = (window as any).ChatDraw;
    const [a, b] = await Promise.all([sdk.participate(), sdk.participate()]);
    return { same: a.id === b.id, remaining: sdk.getState().status.remaining };
  });
  expect(concurrent).toEqual({ same: true, remaining: 0 });
  expect((await request.post(`${path}/pause`, { headers })).status()).toBe(200);
  await page.evaluate(() => (window as any).ChatDraw.refresh());
  await expect(page.locator("#state")).toHaveText("paused");
  expect(await (await request.get(`/h5/campaigns/${c.id}`)).text()).toBe(html);
  const download = await request.get(`/h5/campaigns/${c.id}?download=1`);
  expect(download.headers()["content-disposition"]).toContain(".html");
  expect(await download.text()).toBe(html);
  const publicData = await (
    await request.get(`/api/v1/campaigns/${c.id}`)
  ).json();
  expect(publicData.template_html).toBeUndefined();
  expect(errors).toEqual([]);
});

test("workspace automatically previews edits and scenarios while preserving the page layout", async ({
  page,
}) => {
  await page.addInitScript((key) => {
    if (window === window.top)
      sessionStorage.setItem("shiguang-chatdraw-admin-key", key);
  }, key!);
  await page.goto("/");
  await page.getByRole("button", { name: "创建抽奖活动", exact: true }).click();
  await expect(page.locator("main > .campaign-editor")).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.locator(".topbar")).toBeHidden();
  await expect(page.getByRole("heading", { name: "工作台概览." })).toHaveCount(
    0,
  );
  const editorBounds = await page.locator(".campaign-editor").boundingBox();
  expect(editorBounds!.y).toBe(0);
  expect(editorBounds!.height).toBe(1000);

  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue("");
  await page.getByRole("button", { name: "新建空白页面", exact: true }).click();
  await expect(page.getByLabel("模板 HTML")).toHaveValue(/<body>/);
  await expect(page.getByLabel("模板 HTML")).toHaveValue(/sdk.js/);
  await page.getByRole("button", { name: "保存为草稿", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "活动设置", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("活动名称", { exact: true })).toBeFocused();
  await page.getByLabel("活动名称", { exact: true }).fill("工作台验证");
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await expect(page.locator('iframe[title="H5 模拟预览"]')).toHaveCount(1);
  await expect(
    page.getByRole("tab", { name: "页面模板", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "奖品配置", exact: true }).click();
  await page.getByLabel("奖品 1 名称").fill("礼盒");
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  const source = page.getByLabel("模板 HTML");
  const html =
    '<!doctype html><html><head><script src="/h5/v1/sdk.js"></script><title>{{.Campaign.Name}}</title></head><body><h1>{{.Campaign.Name}}</h1></body></html>';
  await source.fill(html);
  const frame = page.frameLocator('iframe[title="H5 模拟预览"]');
  await expect(frame.locator("h1")).toHaveText("工作台验证");
  await expect(frame.locator('script[src="/h5/v1/sdk.js"]')).toHaveCount(1);
  await expect(
    page.getByText("campaign.design", { exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "预览", exact: true }).click();
  await expect(page.locator(".template-phone-statusbar")).toBeVisible();
  await expect(frame.locator("style[data-preview-scrollbars]")).toHaveCount(1);
  const phoneScreen = await page
    .locator('iframe[title="H5 模拟预览"]')
    .evaluate((el) => ({ width: el.clientWidth, height: el.clientHeight }));
  expect(phoneScreen!.width).toBeGreaterThanOrEqual(380);
  expect(phoneScreen!.height).toBeGreaterThanOrEqual(760);
  await expect(source).toHaveCSS("scrollbar-width", "thin");
  await expect(page.getByRole("button", { name: "更新模拟预览" })).toHaveCount(
    0,
  );
  expect(
    (await page.locator(".template-preview-header").boundingBox())!.height,
  ).toBeLessThanOrEqual(52);

  await page.getByRole("tab", { name: "源码", exact: true }).click();
  await source.fill(html.replace("<h1>", "<h1>已编辑 "));
  await expect(frame.locator("h1")).toHaveText("已编辑 工作台验证");
  await source.fill(html.replace("<h1>", "{{if}}<h1>"));
  await page.getByRole("tab", { name: "预览", exact: true }).click();
  await expect(page.locator(".template-preview-error")).toBeVisible();
  await expect(frame.locator("h1")).toHaveText("已编辑 工作台验证");
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  await source.fill(html.replace("<h1>", "<h1>已编辑 "));
  await expect(page.locator(".template-preview-error")).toHaveCount(0);
  await expect(
    page.locator(".template-preview-disclaimer [role=status]"),
  ).toHaveText("已自动更新");
  await page.getByRole("button", { name: "新建空白页面", exact: true }).click();
  await page.getByRole("button", { name: "撤销模板替换", exact: true }).click();
  await expect(source).toHaveValue(html.replace("<h1>", "<h1>已编辑 "));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "模板", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "源码", exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "预览", exact: true }).click();
  await expect(page.locator(".template-preview-panel")).toBeVisible();
  await expect(source).toBeHidden();
  await expect(frame.locator("h1")).toHaveText("已编辑 工作台验证");
  const viewport = await page
    .locator('iframe[title="H5 模拟预览"]')
    .evaluate((el) => ({ height: el.clientHeight, width: el.clientWidth }));
  expect(viewport.width).toBeGreaterThan(250);
  expect(viewport.height).toBeGreaterThan(200);
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  await expect(source).toBeVisible();
  await page.setViewportSize({ width: 320, height: 640 });
  expect((await source.boundingBox())!.height).toBeGreaterThanOrEqual(160);
  await page.getByRole("tab", { name: "预览", exact: true }).click();
  const phone = await page.locator(".template-phone").boundingBox();
  const canvas = await page.locator(".template-preview-canvas").boundingBox();
  expect(phone!.y).toBeGreaterThanOrEqual(canvas!.y);
  expect(phone!.y + phone!.height).toBeLessThanOrEqual(
    canvas!.y + canvas!.height,
  );
  await expect(page.locator(".template-preview-canvas")).toHaveCSS(
    "overflow-y",
    "hidden",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.getByRole("button", { name: "返回活动列表", exact: true }).click();
  await expect(page.getByRole("heading", { name: "抽奖活动." })).toBeVisible();
  await expect(page.locator(".campaign-editor")).toHaveCount(0);
});

test("live preview updates without timers and ignores an older response", async ({
  page,
}) => {
  await page.addInitScript((key) => {
    if (window === window.top)
      sessionStorage.setItem("shiguang-chatdraw-admin-key", key);
  }, key!);
  await page.goto("/");
  await page.getByRole("button", { name: "创建抽奖活动", exact: true }).click();
  await page.getByLabel("活动名称", { exact: true }).fill("自动预览验证");
  await page.getByRole("tab", { name: "奖品配置", exact: true }).click();
  await page.getByLabel("奖品 1 名称").fill("礼盒");
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  const source = page.getByLabel("模板 HTML");
  const frame = page.frameLocator('iframe[title="H5 模拟预览"]');
  const html = (name: string) =>
    `<!doctype html><html><head></head><body><h1>${name}</h1></body></html>`;
  let requests = 0;
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let markHandled!: () => void;
  const handled = new Promise<void>((resolve) => {
    markHandled = resolve;
  });
  await page.route("**/api/admin/templates/preview", async (route) => {
    requests++;
    const code = route.request().postDataJSON().campaign.template_html;
    if (code.includes("旧响应")) {
      markStarted();
      await held;
      try {
        await route.fulfill({ json: { html: code } });
      } finally {
        markHandled();
      }
    } else await route.fulfill({ json: { html: code } });
  });
  const now = new Date();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.getTime() + 1000));
  await source.fill(html("输入一"));
  await expect(frame.locator("h1")).toHaveText("输入一");
  await source.fill(html("输入二"));
  await expect(frame.locator("h1")).toHaveText("输入二");
  await source.fill(html("最终输入"));
  await expect(frame.locator("h1")).toHaveText("最终输入");
  expect(requests).toBe(3);
  await source.fill(html("旧响应"));
  await started;
  await source.fill(html("最新内容"));
  await expect(frame.locator("h1")).toHaveText("最新内容");
  release();
  await handled;
  await expect(frame.locator("h1")).toHaveText("最新内容");
  expect(requests).toBe(5);
});

test("incomplete draft renders live and only the phone document scrolls", async ({
  page,
}) => {
  await page.addInitScript((key) => {
    if (window === window.top)
      sessionStorage.setItem("shiguang-chatdraw-admin-key", key);
  }, key!);
  await page.goto("/");
  await page.getByRole("button", { name: "创建抽奖活动", exact: true }).click();
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  const source = page.getByLabel("模板 HTML");
  await source.fill(
    "<!doctype html><html><head><style>body{min-height:3000px}</style></head><body><h1>{{.Campaign.Name}}</h1>{{range .Campaign.Prizes}}<p>{{.Name}}</p>{{end}}</body></html>",
  );
  await page.getByRole("tab", { name: "预览", exact: true }).click();
  const frame = page.frameLocator('iframe[title="H5 模拟预览"]');
  await expect(frame.locator("h1")).toHaveText("预览活动");
  await expect(frame.locator("p")).toHaveText("示例奖品 1");
  await expect(source).toHaveCSS("box-shadow", "none");
  await expect(source).toHaveCSS("outline-style", "none");
  await page.getByRole("tab", { name: "活动设置", exact: true }).click();
  await page.getByLabel("活动名称", { exact: true }).fill("未填完也能预览");
  await page.getByLabel("活动开始时间").clear();
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await expect(frame.locator("h1")).toHaveText("未填完也能预览");
  await expect(page.getByLabel("模板 HTML")).toHaveValue(/Campaign.Name/);
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(viewport);
    if (viewport.width <= 900)
      await page.getByRole("tab", { name: "模板", exact: true }).click();
    await page.getByRole("tab", { name: "预览", exact: true }).click();
    await expect(async () => {
      const geometry = await page
        .locator(".template-preview-canvas")
        .evaluate((el) => {
          const c = el.getBoundingClientRect();
          const p = el
            .querySelector(".template-phone")!
            .getBoundingClientRect();
          return {
            overflowY: getComputedStyle(el).overflowY,
            width: el.clientWidth,
            scrollWidth: el.scrollWidth,
            height: el.clientHeight,
            scrollHeight: el.scrollHeight,
            fits:
              p.top >= c.top &&
              p.bottom <= c.bottom &&
              p.left >= c.left &&
              p.right <= c.right,
          };
        });
      expect(geometry.overflowY).toBe("hidden");
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width);
      expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.height);
      expect(geometry.fits).toBeTruthy();
    }).toPass();
  }
  await page.locator('iframe[title="H5 模拟预览"]').hover();
  await page.mouse.wheel(0, 500);
  await expect(async () => {
    expect(
      await frame.locator("body").evaluate(() => window.scrollY),
    ).toBeGreaterThan(0);
  }).toPass();
  expect(
    await page
      .locator(".template-preview-canvas")
      .evaluate((el) => el.scrollTop),
  ).toBe(0);
  await page.getByRole("button", { name: "保存为草稿", exact: true }).click();
  await expect(page.getByLabel("活动开始时间")).toBeFocused();
  await page.getByRole("tab", { name: "奖品配置", exact: true }).click();
  await expect(page.getByLabel("奖品 1 名称")).toHaveValue("");
});

test.describe("phone gesture preview", () => {
  test.use({ hasTouch: true });
  test("mouse drags scroll the document and nested panels without clicking, and touch stays native", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1400 });
    await page.addInitScript((key) => {
      if (window === window.top)
        sessionStorage.setItem("shiguang-chatdraw-admin-key", key);
    }, key!);
    await page.goto("/");
    await page
      .getByRole("button", { name: "创建抽奖活动", exact: true })
      .click();
    await page.getByRole("tab", { name: "页面模板", exact: true }).click();
    await page.getByRole("tab", { name: "源码", exact: true }).click();
    await page
      .getByLabel("模板 HTML")
      .fill(
        `<!doctype html><html><head><style>body{margin:0;min-height:4000px;scroll-behavior:smooth}#scrollbox{height:180px;overflow:auto}#inner{height:1600px}#drag-button{height:120px;width:100%;display:block}#click-button{height:48px;width:100%}</style></head><body><div id="scrollbox"><div id="inner">内部滚动区域</div></div><button id="click-button" onclick="document.getElementById('count').textContent=Number(document.getElementById('count').textContent)+1">点击测试</button><output id="count">0</output><button id="drag-button" onclick="document.getElementById('count').textContent='意外点击'">从按钮处拖动</button><p>向上拖动浏览页面</p></body></html>`,
      );
    await page.getByRole("tab", { name: "预览", exact: true }).click();
    const frame = page.frameLocator('iframe[title="H5 模拟预览"]');
    await expect(frame.locator("#count")).toHaveText("0");
    await expect(frame.locator("html")).toHaveCSS("scrollbar-width", "none");
    await expect(frame.locator("#scrollbox")).toHaveCSS(
      "scrollbar-width",
      "none",
    );
    const drag = async (target: string, from: number, to: number) => {
      const box = (await frame.locator(target).boundingBox())!;
      const x = box.x + box.width / 2;
      await page.mouse.move(x, box.y + box.height * from);
      await page.mouse.down();
      await page.mouse.move(x, box.y + box.height * to, { steps: 12 });
      await page.mouse.up();
    };
    await drag("#scrollbox", 0.8, 0.2);
    expect(
      await frame.locator("#scrollbox").evaluate((el) => el.scrollTop),
    ).toBeGreaterThan(50);
    expect(await frame.locator("body").evaluate(() => window.scrollY)).toBe(0);
    await frame.locator("#click-button").click();
    await expect(frame.locator("#count")).toHaveText("1");
    await drag("#drag-button", 0.9, 0.1);
    expect(
      await frame.locator("body").evaluate(() => window.scrollY),
    ).toBeGreaterThan(50);
    await expect(frame.locator("#count")).toHaveText("1");
    await frame
      .locator("body")
      .evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await frame.locator("#click-button").tap();
    await expect(frame.locator("#count")).toHaveText("2");
    const screen = (await page
      .locator('iframe[title="H5 模拟预览"]')
      .boundingBox())!;
    const session = await page.context().newCDPSession(page);
    const x = screen.x + screen.width / 2;
    const y = screen.y + screen.height * 0.8;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    for (let step = 1; step <= 8; step++)
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: y - step * 12 }],
      });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(async () => {
      expect(
        await frame.locator("body").evaluate(() => window.scrollY),
      ).toBeGreaterThan(20);
    }).toPass();
    expect(
      await page
        .locator(".template-preview-canvas")
        .evaluate((el) => el.scrollTop),
    ).toBe(0);
    await expect(frame.locator("#count")).toHaveText("2");
  });
});

test("SDK guide example runs with one explicit script and static templates receive none", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1400 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((key) => {
    if (window === window.top)
      sessionStorage.setItem("shiguang-chatdraw-admin-key", key);
  }, key!);
  await page.goto("/");
  await page.getByRole("button", { name: "创建抽奖活动", exact: true }).click();
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  await page.locator(".template-syntax > summary").click();
  const guide = page.getByRole("region", { name: "模板与 SDK 使用说明" });
  await expect(
    guide.getByRole("heading", { name: "ChatDraw 函数与返回值" }),
  ).toBeVisible();
  await expect(
    guide.getByText("ChatDraw.subscribe(callback)", { exact: true }),
  ).toBeVisible();
  await expect(
    guide.getByText("await ChatDraw.records(offset = 0)", { exact: true }),
  ).toBeVisible();
  const example = await guide
    .locator(".template-guide-example code")
    .innerText();
  expect(example).toContain('<script src="/h5/v1/sdk.js"></script>');
  await page.locator(".template-syntax > summary").click();
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  const source = page.getByLabel("模板 HTML");
  await expect(source).toHaveValue("");
  await source.fill(example);
  await page.getByRole("tab", { name: "预览", exact: true }).click();
  const frame = page.frameLocator('iframe[title="H5 模拟预览"]');
  await expect(frame.locator("h1")).toHaveText("预览活动");
  await expect(frame.locator('script[src="/h5/v1/sdk.js"]')).toHaveCount(1);
  await frame.getByRole("button", { name: "登录", exact: true }).click();
  await frame.getByRole("button", { name: "立即抽奖", exact: true }).click();
  await expect(frame.locator("#result")).toContainText("恭喜获得 示例奖品 1");
  if (await frame.getByRole("dialog", { name: "奖品领奖" }).isVisible())
    await frame
      .getByRole("dialog", { name: "奖品领奖" })
      .getByRole("button", { name: "关闭", exact: true })
      .click();
  await frame.getByRole("button", { name: "我的记录", exact: true }).click();
  await expect(frame.locator("#result")).toContainText("恭喜获得 示例奖品 1");
  if (await frame.getByRole("dialog", { name: "奖品领奖" }).isVisible())
    await frame
      .getByRole("dialog", { name: "奖品领奖" })
      .getByRole("button", { name: "关闭", exact: true })
      .click();
  await frame.getByRole("button", { name: "退出登录", exact: true }).click();
  await expect(frame.locator("#result")).toHaveText("已退出登录");
  await page.getByLabel("模拟抽奖结果").selectOption("lost");
  await expect(frame.locator("#result")).toHaveText("");
  await frame.getByRole("button", { name: "登录", exact: true }).click();
  await frame.getByRole("button", { name: "立即抽奖", exact: true }).click();
  await expect(frame.locator("#result")).toHaveText("谢谢参与");
  await page.getByRole("tab", { name: "活动设置", exact: true }).click();
  await page
    .getByRole("button", { name: "定时开奖 先报名，到指定时间统一抽取" })
    .click();
  await page.getByRole("tab", { name: "页面模板", exact: true }).click();
  await expect(
    frame.getByRole("button", { name: "报名活动", exact: true }),
  ).toBeVisible();
  await frame.getByRole("button", { name: "登录", exact: true }).click();
  await frame.getByRole("button", { name: "报名活动", exact: true }).click();
  await expect(frame.locator("#result")).toHaveText("报名成功，等待开奖");
  await page.getByRole("tab", { name: "源码", exact: true }).click();
  await source.fill(
    "<!doctype html><html><head></head><body><h1>纯静态模板</h1></body></html>",
  );
  await expect(frame.locator("h1")).toHaveText("纯静态模板");
  await expect(frame.locator('script[src="/h5/v1/sdk.js"]')).toHaveCount(0);
  expect(
    await frame.locator("body").evaluate(() => typeof (window as any).ChatDraw),
  ).toBe("undefined");
  expect(errors).toEqual([]);
});
