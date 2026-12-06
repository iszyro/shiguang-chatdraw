export const sdkExample = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{{.Campaign.Name}}</title>
  <script src="/h5/v1/sdk.js"></script>
</head>
<body>
  <h1>{{.Campaign.Name}}</h1>
  <p>{{.Campaign.Description}}</p>
  <ul>
    {{range .Campaign.Prizes}}
    <li>{{.Name}} · {{.Stock}} 份
      {{if .ImageURL}}<img src="{{.ImageURL}}" alt="" width="72" height="72" />{{end}}
    </li>
    {{end}}
  </ul>
  <p id="status" role="status"></p>
  <button id="login">登录</button>
  <button id="join" disabled>参与活动</button>
  <button id="records" disabled>我的记录</button>
  <button id="logout" hidden>退出登录</button>
  <p id="result" role="status"></p>
  <script>
    const $ = id => document.getElementById(id);
    const message = record => record.status === 'won'
      ? '恭喜获得 ' + record.prize_name
      : record.status === 'pending' ? '报名成功，等待开奖' : '谢谢参与';
    const run = async action => {
      try { await action(); }
      catch (error) { $('result').textContent = error.message; }
    };
    const unsubscribe = ChatDraw.subscribe(state => {
      const {user, phase, status, busy, campaign} = state;
      $('status').textContent = (user?.display_name || '未登录')
        + ' · 状态：' + phase + ' · 剩余机会：' + (status?.remaining ?? '—');
      $('join').textContent = campaign.mode === 'scheduled' ? '报名活动' : '立即抽奖';
      $('join').disabled = busy || !user || phase !== 'active' || status?.remaining === 0;
      $('login').hidden = !!user;
      $('records').disabled = !user || busy;
      $('logout').hidden = !user;
    });
    $('login').onclick = () => run(async () => {
      const {config} = await ChatDraw.ready;
      if (config.wechat_enabled) await ChatDraw.loginWithWechat();
      else if (config.dev_login_enabled) await ChatDraw.login('demo-user');
      else throw new Error('当前没有可用的登录方式');
    });
    $('join').onclick = () => run(async () => {
      const record = await ChatDraw.participate();
      $('result').textContent = message(record);
      if (record.status === 'won') ChatDraw.showClaim(record);
    });
    $('records').onclick = () => run(async () => {
      const {items, total} = await ChatDraw.records(0);
      $('result').replaceChildren();
      for (const record of items) {
        const row = document.createElement('p');
        row.textContent = message(record);
        if (record.status === 'won') {
          const button = document.createElement('button');
          button.textContent = ChatDraw.claimStatus(record) + ' · 领奖详情';
          button.onclick = () => ChatDraw.showClaim(record);
          row.append(button);
        }
        $('result').append(row);
      }
      if (!total) $('result').textContent = '暂无参与记录';
    });
    $('logout').onclick = () => run(async () => {
      await ChatDraw.logout();
      $('result').textContent = '已退出登录';
    });
    ChatDraw.ready.catch(error => { $('result').textContent = error.message; });
    // 若在单页应用中卸载此界面，调用 unsubscribe() 取消订阅。
  </script>
</body>
</html>`;

const methods = [
  [
    "await ChatDraw.ready",
    "Promise<State>",
    "等待登录方式、当前用户和活动状态初始化。ready 是 Promise，不是函数。",
  ],
  [
    "ChatDraw.getState()",
    "State",
    "读取当前状态的独立副本。修改返回对象不会改变 SDK 内部状态。",
  ],
  [
    "ChatDraw.subscribe(callback)",
    "() => void",
    "callback(state) 会立即执行，并在状态变化时再次执行；返回取消订阅函数。",
  ],
  [
    "await ChatDraw.refresh()",
    "Promise<void>",
    "手动同步活动状态、库存和当前用户参与次数。更新结果通过 subscribe 或 getState 读取。",
  ],
  [
    "await ChatDraw.login(userID = 'preview')",
    "Promise<User>",
    "开发体验登录，userID 为字符串；仅在 config.dev_login_enabled 为 true 时可用。正式微信用户使用 loginWithWechat。",
  ],
  [
    "ChatDraw.loginWithWechat()",
    "正式环境跳转；模拟预览返回 Promise<User>",
    "跳转微信授权，完成后返回当前活动页。先检查 config.wechat_enabled。",
  ],
  [
    "await ChatDraw.logout()",
    "Promise<void>",
    "退出当前用户，并清空 SDK 中的个人参与状态。",
  ],
  [
    "await ChatDraw.participate()",
    "Promise<Record>",
    "已登录且 phase 为 active 时调用。即时活动抽奖，定时活动报名；并发调用会合并，失败重试复用幂等键。",
  ],
  [
    "await ChatDraw.records(offset = 0)",
    "Promise<{items: Record[], total: number}>",
    "读取当前用户在本活动的参与记录，每页 20 条；offset 为跳过的记录数，例如下一页传 20。需要登录。",
  ],
  [
    "ChatDraw.showClaim(record)",
    "void",
    "为中奖记录打开领奖详情及共享资料表单，完成后只读。",
  ],
  [
    "await ChatDraw.getRecord(recordID)",
    "Promise<Record>",
    "读取本人单条最新获奖记录及 fulfillment.revision。共享领奖详情会自动刷新并保留未提交输入。",
  ],
  [
    "ChatDraw.claimStatus(record)",
    "string",
    "返回中文领奖状态，例如待提交资料、待发货、已完成。",
  ],
  [
    "await ChatDraw.submitClaim(recordID, values, expectedRevision?)",
    "Promise<Record>",
    "提交本人领奖资料，地址字段使用 ID.recipient、ID.phone、ID.address。",
  ],
  [
    "await ChatDraw.campaigns(offset = 0)",
    "Promise<{items: Campaign[], total: number}>",
    "读取公开活动列表，每页 20 条。模拟预览仅返回当前活动。",
  ],
];

export function TemplateGuide() {
  return (
    <div
      className="template-guide"
      role="region"
      aria-label="模板与 SDK 使用说明"
    >
      <h3>先引用，再调用</h3>
      <p>
        模板为完整 HTML。将下面的同步脚本放在 head 中，排在调用 ChatDraw
        的脚本之前；不要添加 async 或
        defer。默认模板和新建空白页面已经包含这行。
      </p>
      <pre>
        <code>{'<script src="/h5/v1/sdk.js"></script>'}</code>
      </pre>
      <p>
        渲染器只注入活动快照数据，不会替你补 SDK 引用。SDK
        不自动生成按钮、登录弹窗或结果界面，需要在模板中编写自己的交互。
      </p>
      <h3>固定内容：Go 模板</h3>
      <dl>
        <dt>
          <code>{"{{.Campaign.Name}}"}</code>
        </dt>
        <dd>
          活动名称；说明为 <code>{"{{.Campaign.Description}}"}</code>。
        </dd>
        <dt>
          <code>{"{{range .Campaign.Prizes}}…{{end}}"}</code>
        </dt>
        <dd>
          遍历奖品，字段为 ID、Name、ImageURL、Stock、Weight。例如{" "}
          <code>
            {'{{if .ImageURL}}<img src="{{.ImageURL}}" alt="">{{end}}'}
          </code>
          。
        </dd>
        <dt>
          <code>{"{{date .Campaign.StartsAt}}"}</code>
        </dt>
        <dd>格式化北京时间；结束时间为 EndsAt，定时开奖时间为 DrawAt。</dd>
        <dt>
          <code>{"{{probability .Weight}}%"}</code>
        </dt>
        <dd>
          在奖品循环内计算奖项的配置概率。Mode 为 instant 或
          scheduled，PerUserLimit 为每人参与次数。
        </dd>
      </dl>
      <p>
        固定内容在发布时生成 HTML；用户、活动阶段、实时库存和参与结果从 SDK
        读取。模板最大 256 KiB，生成页面最大 2 MiB。
      </p>
      <h3>ChatDraw 函数与返回值</h3>
      <dl className="template-guide-methods">
        {methods.map(([signature, returns, description]) => (
          <div key={signature}>
            <dt>
              <code>{signature}</code>
            </dt>
            <dd>
              <span className="template-guide-return">返回 {returns}</span>
              <p>{description}</p>
            </dd>
          </div>
        ))}
      </dl>
      <h3>State 状态对象</h3>
      <dl>
        <dt>
          <code>campaign</code>
        </dt>
        <dd>
          活动发布快照，字段使用 JSON 小写命名，例如
          name、mode、prizes。实时库存为{" "}
          <code>campaign.inventory[prizeID]</code>。
        </dd>
        <dt>
          <code>user</code>
        </dt>
        <dd>未登录为 null；登录后包含 id、display_name、provider。</dd>
        <dt>
          <code>config</code>
        </dt>
        <dd>可用登录方式：wechat_enabled、dev_login_enabled。</dd>
        <dt>
          <code>status</code>
        </dt>
        <dd>
          未登录或尚未同步时为 null；包含 used、remaining、latest_record。
          <code>status.remaining</code> 是用户剩余参与次数。
        </dd>
        <dt>
          <code>phase</code>
        </dt>
        <dd>
          upcoming（未开始）、active（进行中）、paused（暂停）、ended（已结束）。定时活动报名截止后
          phase 为 ended，结果仍可能为 pending。
        </dd>
        <dt>
          <code>busy / error / preview</code>
        </dt>
        <dd>
          busy 表示正在提交参与请求；error 为错误消息字符串；preview
          表示是否处于模拟环境。
        </dd>
      </dl>
      <h3>参与记录与错误</h3>
      <p>
        Record 包含
        id、campaign_id、user_id、status、prize_id、prize_name、created_at、claimed_at、fulfillment_status、fulfillment_prize、fulfillment。status
        为 won（中奖）、lost（未中奖）或
        pending（已报名，等待开奖）；未中奖或等待时奖品字段可能为 null。
      </p>
      <p>
        异步调用要用 try/catch。错误包含 message，以及可能的 code 和 HTTP
        status；例如
        unauthorized（需登录）、campaign_closed（不在参与阶段）、participation_limit（次数用尽）。
      </p>
      <p>
        SDK 在页面可见时每 5
        秒同步，回到前台也会同步。预览使用模拟用户和内存记录，不产生真实参与数据；重新渲染预览后会重置。
      </p>
      <h3>完整示例：登录、参与、记录、退出</h3>
      <p>下面的 HTML 可直接作为模板使用，支持即时抽奖与定时报名。</p>
      <pre
        className="template-guide-example"
        tabIndex={0}
        aria-label="SDK 完整 HTML 示例"
      >
        <code>{sdkExample}</code>
      </pre>
    </div>
  );
}
