# H5 活动模板

每个活动独立保存完整 HTML 模板。管理台新建活动时模板为空，点击「填入默认模板」可载入当前 H5 样式；已有内容会被替换。草稿允许保存不完整的模板，预览和发布时才执行模板编译与渲染。

数据库只保存模板源码与活动配置。发布时将固定信息渲染成完整 HTML，写入 `WebDir/h5/campaigns/{id}.html`。数据库事务内完成状态变更、库存初始化和审计后，先将完整页面写入临时文件并同步，再原子创建正式文件，随后提交数据库事务。模板为空、语法错误、字段不存在或写盘失败时，活动保持草稿；数据库明确回滚时删除本次生成的文件。发布成功后模板、活动规则和生成的 HTML 均不可通过管理接口修改。暂停、恢复、结束及开奖不会重新生成页面。

页面地址保持 `/h5/campaigns/{id}`。服务直接读取对应磁盘文件，不查询数据库，不在请求时执行模板，也不回退到公共页面；没有文件的活动返回 404。`/h5/campaigns/{id}.html` 也可直接访问同一文件。添加 `?download=1` 可下载同一份 HTML。下载的 HTML 依赖站点 SDK、API 和引用的外部资源，需在本服务同域下运行，不是离线应用。

## 模板语法

采用 Go `html/template`，仅向模板传入 `.Campaign`。文本、HTML 属性和 JavaScript 上下文按 Go 模板规则自动转义，不提供绕过转义的函数。

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8">
    <title>{{.Campaign.Name}}</title>
    <script src="/h5/v1/sdk.js"></script>
  </head>
  <body>
    <h1>{{.Campaign.Name}}</h1>
    <p>{{.Campaign.Description}}</p>
    <ul>
      {{range .Campaign.Prizes}}
      <li>{{.Name}} · {{.Stock}} 份
        {{if .ImageURL}}<img src="{{.ImageURL}}" alt="">{{end}}
      </li>
      {{end}}
    </ul>
    <button id="login">登录</button>
    <button id="participate" disabled>参与</button>
    <p id="result" role="status"></p>
    <script>
      const button = document.getElementById('participate');
      ChatDraw.subscribe(({phase, user, status, busy}) => {
        button.disabled = busy || phase !== 'active' || !user || status?.remaining === 0;
      });
      document.getElementById('login').onclick = async () => {
        const {config} = await ChatDraw.ready;
        if (config.wechat_enabled) await ChatDraw.loginWithWechat();
        else if (config.dev_login_enabled) await ChatDraw.login('demo-user');
      };
      button.onclick = async () => {
        try {
          const record = await ChatDraw.participate();
          document.getElementById('result').textContent = record.status === 'won'
            ? '恭喜获得 ' + record.prize_name
            : record.status === 'pending' ? '报名成功，等待开奖' : '谢谢参与';
        } catch (error) {
          document.getElementById('result').textContent = error.message;
        }
      };
    </script>
  </body>
</html>
```

常用固定字段：`ID`、`Name`、`Description`、`Mode`、`StartsAt`、`EndsAt`、`DrawAt`、`PerUserLimit`、`MissWeight`、`Prizes`。奖品字段：`ID`、`Name`、`ImageURL`、`Stock`、`Weight`。`date` 函数格式化北京时间；`probability` 将奖项权重换算为百分比，例如 `{{probability .Weight}}%`。模板上限 256 KiB，生成页面上限 2 MiB。

状态、当前库存、用户信息、剩余机会和开奖结果应从 SDK 读取，不要作为固定模板内容写死。SDK 保持活动名称、时间、奖品等发布快照不变，合并实时字段及可修改的领奖说明；抽奖资格和结果始终由服务器校验。

## SDK v1

系统只在模板 `head` 开头注入发布快照数据。使用 SDK 时，模板必须显式写入 `<script src="/h5/v1/sdk.js"></script>`，并放在调用 `ChatDraw` 的脚本之前；不要添加 `async` 或 `defer`。默认模板和新建空白页面已包含此引用，预览、保存和发布时都不会自动补上 SDK 脚本。不使用 SDK 的纯展示模板可以省略引用。默认模板的 UI 脚本和样式也位于 `/h5/v1/`。这些路径构成 v1 契约，后续不兼容的修改应发布到 v2 并保留 v1 资源。

自定义模板和空白模板只依赖 `/h5/v1/sdk.js`，界面样式与交互由模板内联 CSS/JS 实现，通过 `ChatDraw` 接口调用登录、抽奖和记录查询。AI 编辑同样遵循此规则，即使输入来自默认模板，也应将默认界面依赖改为内联实现。`/h5/v1/app.css` 和 `/h5/v1/default.js` 仅供系统默认模板使用。

| 接口 | 行为 |
| --- | --- |
| `await ChatDraw.ready` | 完成登录方式、当前用户与活动状态初始化，返回状态快照 |
| `ChatDraw.getState()` | 获取独立副本，不可通过修改它更改 SDK 内部状态 |
| `ChatDraw.subscribe(fn)` | 立即及每次更新时通知，返回取消订阅函数 |
| `await ChatDraw.refresh()` | 刷新活动状态、库存与当前用户参与额度 |
| `await ChatDraw.login(userID)` | 开发体验登录，仅在服务显式启用该方式时可用 |
| `ChatDraw.loginWithWechat()` | 跳转微信授权，授权后返回活动地址 |
| `await ChatDraw.logout()` | 退出当前用户 |
| `await ChatDraw.participate()` | 根据活动模式抽奖或报名，返回参与记录 |
| `await ChatDraw.records(offset = 0)` | 查询当前用户在本活动的记录，每页 20 条 |
| `ChatDraw.claimStatus(record)` | 返回按交付方式区分的中文领奖状态 |
| `ChatDraw.showClaim(record)` | 打开详情并读取最新记录；显示可复制的完整编号，完成后只读 |
| `await ChatDraw.getRecord(recordID)` | 读取本人单条最新记录及资料版本 |
| `await ChatDraw.submitClaim(recordID, values, expectedRevision?)` | 提交或修改本人领奖资料，返回更新记录；地址键为 `<字段ID>.recipient/phone/address` |
| `await ChatDraw.campaigns(offset = 0)` | 获取公开活动列表，每页 20 条 |

状态快照包含 `campaign`、`user`、`config`、`status`、`busy`、`error`、`phase`、`preview`。`status` 为 `{used, remaining, latest_record}`；`phase` 为 `active`、`upcoming`、`paused` 或 `ended`。定时活动报名结束到开奖完成之间同样禁止参与，可结合 `campaign.state` 和 `latest_record.status` 展示等待开奖。

SDK 在页面可见时每 5 秒刷新，重新获得焦点或回到前台也会刷新。并发刷新和参与请求合并；参与等待已有刷新完成，避免旧额度覆盖新结果。失败后再次调用 `participate()` 会复用原幂等键，成功才清除。SDK 不自动弹出 UI，自定义模板自行呈现登录、错误和结果。中奖结果及个人记录应提供入口调用 `ChatDraw.showClaim(record)`，可复用共享领奖表单。提交成功会刷新个人状态，并触发 document 上的 `chatdraw:claim-updated` 事件，`event.detail` 为更新后的记录，可据此更新已展示的列表。领奖状态和交付信息来自本人记录接口，不能从公开活动读取。

## 模拟预览

管理台可选择进行中、未开始、已暂停或已结束，并指定即时活动模拟中奖或未中奖；定时活动返回模拟报名成功。预览采用与发布相同的服务端渲染器，但注入模拟 SDK 传输，用户、库存变化和记录仅存在于 iframe 内存中，刷新预览后重置。

预览 iframe 不授予同源权限，通过 CSP 禁止网络 API 请求和表单提交；允许脚本、样式与图片资源加载。页面不能读取管理台的 Cookie 或浏览器存储。编辑模板或修改活动、模拟选项后立即重新渲染；过期请求会取消。尚未填写完整的活动字段仅在预览中使用示例值，不会改动或放宽保存校验。手机预览隐藏滚动条，支持鼠标按住拖动和原生触摸滑动。模板与 SDK 使用说明也可在编辑器中展开查看。

模板仅供可信管理员配置。发布页面允许自定义脚本、内联样式及 HTTP/HTTPS 外部资源，仍禁止被其他页面嵌入；管理台继续使用自身严格 CSP。外部资源不随 HTML 固定，其内容变化可能影响已发布页面。

## 文件目录与部署

`webui.New(WebDir)` 只依赖静态目录，不接收数据库连接。业务服务通过文件发布器写入 `WebDir/h5/campaigns/{id}.html`；临时文件和目录列表不对外开放。默认前端构建保留输出目录中的活动文件。

运行进程需要对此目录有写权限。Docker 镜像设置目录所有者，Compose 将活动目录挂载到持久化卷。多个实例必须共享这个目录；跨主机部署需要共享文件系统。前端资源仍来自镜像，活动 HTML 独立持久化。

一次性执行服务命令 `-backfill-h5` 可处理已有活动：缺少页面的已发布活动从数据库模板生成文件；历史活动没有模板时填入默认模板并生成。已有文件不重写，草稿不会生成页面。文件丢失时也可显式执行该命令重建，但应依靠持久化目录保留发布产物，而非将重建当作每次部署的正常流程。

数据库与文件系统没有跨资源事务。进程若在文件落盘和数据库提交之间中断，可能留下未完成发布的文件；再次发布该草稿或执行 `-backfill-h5` 会清理残留文件。数据库提交结果不明确时保留完整文件，避免删除可能已发布的页面，通过活动状态确认结果，必要时执行一次性回填。参与接口始终独立校验活动是否已发布及其当前状态。

旧活动回填需要显式执行，正常启动和活动页面请求均没有旧页面兼容或动态生成分支。`-migrate-only` 只执行数据库结构迁移，不生成 HTML 文件。

浏览器测试辅助脚本位于 `scripts/render_h5_fixture.py`，使用 Python 调用真实管理员预览接口生成测试快照，需要设置 `ADMIN_API_KEY` 和可选的 `E2E_BASE_URL`。


共享领奖详情在打开时、回到前台时和页面可见期间每 5 秒读取最新记录。更新状态、退回原因和交付结果时，保留正在编辑且尚未提交的字段；未编辑的字段同步服务端值。完成交付后锁定表单并显示实际保存的资料，若存在未提交修改则明确提示其未保存。请求过程中禁止重复提交；旧版本响应不能覆盖较新记录，关闭窗口会取消读取请求，退出或切换账号关闭详情。自动刷新发现变化会触发 `chatdraw:record-updated` 事件，`event.detail` 是最新记录；默认模板据此同步已打开的中奖结果和记录列表。
