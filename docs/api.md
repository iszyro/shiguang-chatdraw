# HTTP API

基础路径 `/api`，JSON 编码。所有日期传 RFC3339（含时区）。时间比较由服务端执行；用户参与窗口为开始时间包含、结束时间不包含。

## 鉴权

- 管理接口：`Authorization: Bearer <ADMIN_API_KEY>`，密钥至少 24 字节。
- 用户参与及我的记录：使用登录后的 HttpOnly 会话 Cookie（微信登录或开发体验登录建立）。
- 每次参与必须传 `Idempotency-Key`，1～128 字节。同一活动、用户、键返回同一已提交记录。键在不同用户之间独立。
- 管理接口的审计操作人统一记录为 `admin`。
- Cookie 写接口检查 Origin，必须与当前请求的站点来源一致。管理台不签发用户令牌。

公开活动列表和详情包含 `server_time`，H5 用于校准显示时间；最终参与时间由服务端校验。

## 管理接口

| 方法 | 路径 | 功能 |
| --- | --- | --- |
| GET | `/api/admin/overview` | 总活动、进行中活动、参与、中奖、待核销和近七日趋势 |
| GET | `/api/admin/campaigns` | 活动分页，支持 `status`、`search` |
| POST | `/api/admin/campaigns` | 创建草稿 |
| GET | `/api/admin/campaigns/{id}` | 活动、实时库存、参与及中奖统计 |
| PUT | `/api/admin/campaigns/{id}` | 完整替换草稿配置；发布后禁止编辑 |
| POST | `/api/admin/campaigns/{id}/publish` | 发布草稿、初始化库存 |
| POST | `/api/admin/campaigns/{id}/pause` | 暂停新参与；不会取消定时开奖 |
| POST | `/api/admin/campaigns/{id}/resume` | 在活动尚未结束时恢复 |
| POST | `/api/admin/campaigns/{id}/close` | 手动结束即时活动；定时活动由 worker 结算后结束 |
| GET | `/api/admin/records` | 参与记录分页，支持 `campaign_id`、`status`、`fulfillment_status`、`search`（用户 ID 或完整获奖记录编号） |
| GET | `/api/admin/records/{id}` | 获取单条获奖记录及最新资料版本 |
| GET | `/api/v1/me/records/{id}` | 获取本人单条记录，其他用户返回 404 |
| POST | `/api/admin/records/{id}/claim` | 现场核销，校验领奖资料，重复操作安全 |
| POST | `/api/admin/records/{id}/fulfillment` | 退回资料、完成交付、更正交付信息 |
| PUT | `/api/admin/campaigns/{id}/prize-instructions` | 修改奖品领奖说明 |
| GET | `/api/admin/audits` | 审计记录分页 |

分页统一使用 `limit`（默认 20，1～100）和 `offset`（默认 0，上限 1000000）。返回：

```json
{"items": [], "total": 0}
```

发布状态 `state`：`draft`、`active`、`paused`、`completed`。`active` 表示已发布。活动列表和详情另返回服务端计算的 `phase`：`draft`（草稿）、`upcoming`（未开始）、`ongoing`（进行中）、`paused`（已暂停）、`awaiting_draw`（待开奖）、`ended`（已结束）。活动列表的 `status` 支持按这些阶段筛选，并兼容原发布状态。即时活动到期后后台自动置为 `completed`；定时活动截止报名后显示待开奖，结果提交后才结束。记录状态：`pending`、`won`、`lost`。核销是 `won` 记录上非空的 `claimed_at`，不改变中奖状态。

### 活动创建 / 修改

```json
{
  "name": "冬日暖心好礼",
  "description": "中奖后请联系运营领取",
  "template_html": "<!doctype html><html><head><title>{{.Campaign.Name}}</title></head><body><h1>{{.Campaign.Name}}</h1></body></html>",
  "mode": "instant",
  "starts_at": "2026-12-04T09:00:00+08:00",
  "ends_at": "2026-12-11T18:00:00+08:00",
  "draw_at": null,
  "per_user_limit": 3,
  "miss_weight": 70,
  "prizes": [
    {"name": "精选礼盒", "image_url": "https://example.com/gift.jpg", "stock": 20, "weight": 1},
    {"name": "咖啡兑换券", "stock": 100, "weight": 29}
  ]
}
```

上例概率为 1%、29%、70% 未中奖。库存耗尽后抽到该奖项视为未中奖，不重新抽取也不提高其他奖项概率。

定时活动：`mode=scheduled`，`per_user_limit=1`，`draw_at>=ends_at`；奖品 `stock` 即中奖名额，`weight` 和 `miss_weight` 不参与计算，建议传 0。每场总中奖名额不超过 100000。报名不足时按配置顺序分配奖项。

奖品 `image_url` 为可选首图 URL，可省略或传空字符串清除；仅支持 HTTP / HTTPS 地址，不含用户名密码，最长 2048 字节。管理台详情和 H5 奖品列表展示首图，加载失败时回退到默认样式。

每场 1～50 个奖项。每项库存 1～1000000000，权重 0～1000000000；即时活动总权重大于 0。每人次数 1～100。创建或编辑时传入的 ID、状态、创建时间由服务器覆盖，奖项 ID 由服务器生成。发布时活动结束时间必须仍在未来。

`template_html` 为每场活动的完整 Go HTML 模板，草稿可为空，发布前必须有效；发布时生成固定 HTML 并写入 `WebDir/h5/campaigns/{id}.html`，写盘失败会回滚发布，发布后不可修改。列表和公共活动 JSON 不返回模板源码，管理员单场详情返回源码。

成功创建返回 HTTP 201 和活动对象；更新返回 HTTP 200。草稿查询中的库存为计划库存，发布后为实际余额，`inventory` 以奖项 ID 为键。状态操作和核销成功返回 `{"ok":true}`。

### 对话设计模板

以下接口均需管理密钥：

- `GET /api/admin/templates/design/providers`：返回供应商配置，例如 `{"providers":[{"id":"openai","name":"OpenAI","model":"gpt-4o-mini","models":["gpt-4o-mini","gpt-4o"],"base_url":"https://api.openai.com/v1","enabled":true,"has_api_key":true,"available":true}]}`。`model` 是默认模型；密钥仅返回 `has_api_key` 状态，不回显内容。
- `PUT /api/admin/templates/design/providers/{provider}`：保存配置，供应商仅支持 `openai` 和 `deepseek`。请求示例：`{"base_url":"https://api.openai.com/v1","models":["gpt-4o-mini","gpt-4o"],"default_model":"gpt-4o-mini","api_key":"新密钥","clear_api_key":false,"enabled":true}`。模型列表须为 1～30 个不重复、非空的 ID，默认模型必须包含在列表中。`api_key` 省略或留空保留原密钥，`clear_api_key=true` 清除密钥，清除与替换不可同时使用。Base URL 仅支持 HTTP/HTTPS，不允许 URL 凭据、查询参数或片段。配置保存到 PostgreSQL 后立即生效，成功返回更新后的完整 `providers` 列表。保存记录 `design_provider.update` 审计，不包含密钥。供应商配置仅使用管理台提交并保存到 PostgreSQL 的值，不读取供应商环境变量；首次使用须先保存配置，密钥清除或供应商停用后不可调用。
- `POST /api/admin/templates/design/providers/{provider}/healthz`：连接测试，需管理鉴权，请求结构与供应商 PUT 相同。使用传入的尚未保存的接口地址和默认模型，以最小模型调用验证接口和密钥；API Key 留空时复用已有密钥，`clear_api_key=true` 时不复用。无须启用供应商，不保存配置、不写变更审计。成功返回 `{"ok":true,"provider":"openai","model":"gpt-4o-mini","latency_ms":125,"message":"连接成功，模型调用正常"}`。模型调用限制 16 个输出 token，10 秒超时，测试会产生少量用量。未填密钥或非法配置返回 400，鉴权失败 401，目标端口拒绝连接返回 502（`design_connection_refused`），其他上游错误返回 502（`design_connection_failed`），超时返回 504（`design_connection_timeout`）；响应不包含密钥或上游原始错误详情。
- `POST /api/admin/templates/design`：根据当前草稿配置和模板生成新模板，不保存或发布活动。

请求体：

```json
{
  "provider": "deepseek",
  "model": "deepseek-chat",
  "prompt": "奖品改成横向滑动卡片，保留登录和参与按钮",
  "campaign": {
    "name": "冬日暖心好礼",
    "description": "中奖后请联系运营领取",
    "template_html": "",
    "mode": "instant",
    "starts_at": "2026-12-04T09:00:00+08:00",
    "ends_at": "2026-12-11T18:00:00+08:00",
    "draw_at": null,
    "per_user_limit": 3,
    "miss_weight": 70,
    "prizes": [{"name":"咖啡券","stock":20,"weight":30}]
  },
  "history": [
    {"role":"user","content":"使用蓝色主题"},
    {"role":"assistant","content":"已调整为蓝色主题"}
  ]
}
```

`campaign` 为上文活动创建的完整对象，必须通过相同的配置校验，未保存的草稿也可使用。`provider` 仅支持 `openai` 和 `deepseek`；`model` 省略时使用该供应商默认模型，否则必须在供应商的模型列表中；`prompt` 非空且不超过 8000 字节；`history` 可省略，最多 20 条，仅允许 user/assistant，每条非空且不超过 8000 字节。当前模板最多 256 KiB。

传入可选 `task_id`（小写 UUID）启用同轮介入；任务注册后首先返回 `event: ready`，数据为 `{"type":"ready","task_id":"原任务ID"}`。收到 ready 后，可向 `POST /api/admin/templates/design/{task_id}/messages` 发送 `{"prompt":"补充想法"}`，需要相同管理员鉴权；接受返回 202，已结束返回 409。每轮最多接受 20 条补充消息。补充消息保留原始需求与上下文，仍通过原 SSE 连接发送 tip 和一个最终 result/reply，不新建设计任务。模型接口无法修改已经提交的输入，因此服务内部取消当前模型调用，再携带全部需求继续同一任务；3 分钟总时限不重置。任务仅在当前进程内存中存活，刷新、中断连接或重启服务会结束任务。多实例部署须把同一任务的连接与补充消息路由到同一实例。

成功连接返回 `Content-Type: text/event-stream`。先判断最新消息意图，问答、方案讨论或意图不明确时只返回 `event: reply`，数据为 `{"type":"reply","message":"中文回复"}`，随后结束，不产生模板和步骤。只有明确要求生成或修改页面才进入以下步骤：

```text
event: tip
data: {"type":"tip","step":"activity_type","message":"正在查看活动类型 · 即时抽奖"}

event: tip
data: {"type":"tip","step":"prizes","message":"正在查看奖品 · 共 2 项"}

event: result
data: {"type":"result","message":"已调整为滑动卡片","html":"完整的 HTML 模板"}

```

五个步骤依次为 `activity_type`、`prizes`、`template`、`generate`、`validate`；`result` 仅在模板通过校验后发送。生成阶段使用模型流式输出，并节流发送 `event: progress`，数据为 `{"type":"progress","step":"generate","characters":1280}`；`characters` 为累计收到的模型输出字符数（含 JSON 包装），不是完成百分比，不包含未校验的 HTML。客户端收到 `result` 后自动填入模板并更新预览；如果生成期间活动配置或模板已被手动更改，则保留手动内容并提示重新生成。每 15 秒发送 SSE 注释心跳，客户端应忽略注释。生成阶段失败发送 `event: error`，数据为 `{"type":"error","message":"错误说明"}`，随后关闭连接；HTTP 已为 200，客户端必须检查事件并把缺少 `result` 或 `reply` 终止事件的断流视为失败。连接建立前的鉴权、请求校验和模型未配置错误使用普通 JSON，分别返回 401、400、503（`design_unavailable`）。超时为 3 分钟，客户端中断连接会取消模型请求。反向代理应关闭此接口的响应缓冲并设置大于 3 分钟的读取超时。

### 临时预览链接

`POST /api/admin/templates/preview-links` 需管理员鉴权，请求体与 `/templates/preview` 相同（campaign、phase、result）。成功返回 201：`{"url":"/api/previews/随机令牌","expires_at":"ISO时间"}`。服务端强制以 Preview 模式渲染当前草稿，无须保存或发布活动。

`GET/HEAD /api/previews/{token}` 凭随机链接访问，无须登录，返回生成时的 HTML 页面快照。有效期 1 小时；不存在返回 404，已检测到过期返回 410。页面使用 CSP sandbox 隔离并禁止 API 网络请求，抽奖等交互均为模拟。链接不含管理密钥，二维码在浏览器本地生成。

临时快照保存在服务内存中，每个进程最多 128 份、总计 32 MiB，容量不足返回 503。过期数据会在读取或创建链接时回收，重启服务会使链接失效。多实例部署须让临时链接请求访问创建快照的同一实例。链接是固定快照，修改页面后需重新生成；已有链接在到期前保持不变。

## 用户接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/campaigns` | 非草稿活动分页，支持 `status`、`search`；无需登录 |
| GET | `/api/v1/campaigns/{id}` | 获取非草稿活动，无需登录 |
| GET | `/api/v1/campaigns/{id}/me` | 当前用户已用次数、剩余次数和最近结果 |
| POST | `/api/v1/campaigns/{id}/draw` | 即时抽奖，需用户身份与幂等键 |
| POST | `/api/v1/campaigns/{id}/entries` | 定时报名，需用户身份与幂等键 |
| GET | `/api/v1/me/records` | 仅返回当前用户的参与记录；支持 `campaign_id`、`status` 及分页 |

参与接口不需要请求体。返回 HTTP 200：

```json
{
  "id": "9a755cc0-99f1-4e8b-a208-1d28c117dd84",
  "campaign_id": "544925a7-e810-48bd-ae07-984a754ab552",
  "campaign_name": "冬日暖心好礼",
  "user_id": "user-001",
  "idempotency_key": "request-001",
  "status": "won",
  "prize_id": "b20c6e96-f14b-4305-9a86-888854e82945",
  "prize_name": "精选礼盒",
  "created_at": "2026-12-04T10:00:00Z",
  "decided_at": "2026-12-04T10:00:00Z",
  "claimed_at": null
}
```

未中奖时 `status=lost`，奖项字段为 null；定时报名时 `status=pending`，奖项和 `decided_at` 为 null。开奖后用我的记录查询结果。同一报名幂等键重试会返回该记录的最新开奖结果。

## 错误与重试

```json
{"error":{"code":"participation_limit","message":"已达到本活动的参与次数上限"}}
```

| HTTP | code | 含义 |
| --- | --- | --- |
| 400 | invalid_input | 字段、UUID、JSON 或幂等键不合法 |
| 401 | unauthorized | 管理密钥不正确，或用户未登录或缺少可信身份 |
| 404 | not_found | 活动 / 记录不存在，或用户访问草稿 |
| 409 | campaign_closed | 尚未开始、已暂停或已结束 |
| 409 | participation_limit | 已达到参与上限 |
| 409 | invalid_state | 禁止的状态迁移、修改已发布活动或核销非中奖记录 |
| 503 | retryable | 库存锁争用或请求超时；包含 `Retry-After: 1` |
| 500 | internal_error | 未分类服务故障 |

只有提交成功才消耗次数和库存。网络异常、超时、503 或不确定的 500 可使用原 `Idempotency-Key` 带退避重试。不要用新键盲目重试，以免一次点击产生多次参与。多次独立抽奖则必须使用不同键。

`GET /healthz` 返回进程状态，`GET /readyz` 检查数据库连通性。


## H5 模板接口

以下两个接口均需要管理员 Bearer 密钥：

- `GET /api/admin/templates/default`：返回 `{ "html": "完整默认模板" }`，由用户主动点击填入。
- `POST /api/admin/templates/preview`：请求 `{ "campaign": {活动配置}, "phase": "active", "result": "won" }`，返回 `{ "html": "已静态化的模拟预览页面" }`。`phase` 支持 `active/upcoming/paused/ended`，`result` 支持 `won/lost`；定时活动模拟报名成功。该接口不保存活动、页面或参与记录。

公开活动页面 `GET/HEAD /h5/campaigns/{id}` 直接读取发布时生成的 HTML 文件，不查询数据库；缺失文件返回 404，磁盘读取失败返回 503。`?download=1` 返回同一 HTML 文件下载。`/h5` 为活动入口，`/h5/preview` 为管理台使用的隔离预览容器，不接收真实参与请求。

模板语法、SDK 接口与迁移说明见 [H5 活动模板](h5-templates.md)。

## 领奖与交付

奖品支持 `delivery_method`：`shipping`（快递）、`online`（线上交付）、`onsite`（现场领取，默认）。`claim_instructions` 是领奖说明，最多 4000 字节。`claim_fields` 最多 20 项，例如：

```json
{
  "delivery_method": "shipping",
  "claim_instructions": "请填写可收件的地址",
  "claim_fields": [
    {"id":"recipient","label":"收货地址","type":"address","required":true,"hint":"请包含详细门牌号"}
  ]
}
```

字段类型为 `text`、`textarea`、`phone`、`email`、`address`。ID 在同一奖品内唯一，只允许 1～64 位字母、数字、下划线和连字符；名称必填，最长 200 字节，提示最长 500 字节。地址由收件人、手机号、详细地址组成，不使用省市区联动。选填地址一旦填写任何部分，三个部分均须填写完整。字段和交付方式发布后锁定；说明可通过 `PUT /api/admin/campaigns/{id}/prize-instructions` 修改，请求 `{"prize_id":"奖品ID","instructions":"新说明"}`。

中奖记录返回 `fulfillment_prize`（对应奖品配置）、`fulfillment_status` 和 `fulfillment`。抽奖结果 `status=won` 不因领奖变化。领奖状态为：

| 值 | 含义 |
| --- | --- |
| `awaiting_submission` | 待提交资料 |
| `needs_correction` | 主办方已退回，待补充资料 |
| `awaiting_delivery` | 待发货、待交付或待领取，按交付方式展示 |
| `completed` | 已完成，现场领取显示已领取 |

无字段奖品直接待交付；有字段奖品必须先提交，即使字段均为选填。活动结束不影响领奖和交付，无自动过期或库存回补。记录查询支持独立的 `fulfillment_status` 筛选，与开奖结果 `status` 筛选叠加使用。

用户通过 `POST /api/v1/me/records/{id}/claim` 提交或修改本人资料，沿用会话 Cookie 与同源校验：

```json
{"values":{"recipient.recipient":"张三","recipient.phone":"13800138000","recipient.address":"上海市测试路1号"}}
```

普通字段以字段 ID 为键；地址字段使用 `<ID>.recipient`、`<ID>.phone`、`<ID>.address`。每个值最长 4000 字节，手机号和邮箱有基本格式校验，拒绝未配置的字段。交付前可修改，完成后锁定。提交成功清除退回原因。访问其他用户的记录返回 404。

主办方通过 `POST /api/admin/records/{id}/fulfillment` 操作，成功返回更新后的完整记录：

- 退回：`{"action":"return","expected_revision":1,"reason":"请补充门牌号"}`；必须已提交且未完成，原因必填且不超过 2000 字节。
- 快递完成：`{"action":"complete","expected_revision":3,"delivery":{"carrier":"顺丰","tracking_number":"SF123"}}`；物流公司、单号均必填，各不超过 200 字节，录入后直接完成，无需用户确认收货。
- 线上完成：`{"action":"complete","expected_revision":3,"delivery":{"content":"兑换码或领取链接"}}`；内容必填且不超过 8000 字节，仅获奖本人和后台可见。
- 现场核销：`{"action":"complete","expected_revision":3}`；主办方核对用户获奖记录后操作，无二维码或核销码。
- 完成后更正：`{"action":"correct","expected_revision":4,"delivery":{"carrier":"顺丰","tracking_number":"正确单号"}}`；线上同理。保留首次完成时间和此前交付内容，不能撤销完成。现场领取没有可更正的交付字段。

退回中的记录不可交付。重复提交相同完成信息不会重复记账；完成后更换交付信息必须使用 `correct`。旧的管理 `/claim` 路径只适用于无需填写交付内容的现场核销，执行相同资料校验，不能绕过新流程。

`fulfillment` 包含 `values`、`submitted_at`、`return_reason`、`delivery`、`history`。历史按操作顺序记录时间、操作人和动作，交付、更正历史包含当时的交付信息。业务更新与 `record.submit/return/complete/correct` 审计在同一事务中提交，记录行锁串行处理资料和交付更新。用户查询仅返回本人记录；公开活动不包含领奖资料。管理台普通 CSV 导出包含领奖状态，排除个人资料、交付内容和操作历史。


### 资料版本与交付核对

`fulfillment.revision` 是记录版本，从 0 开始，每次提交、退回、完成或更正后递增。主办方必须先读取记录，核对资料，再在所有交付操作（包括退回、更正、原 `/claim` 核销接口）中传入 `expected_revision`。上文示例数字仅作示意，应使用实际读取的版本；省略返回 400。版本变化返回 HTTP 409、`error.code=record_changed`，不修改记录和审计。后台刷新最新资料、保留已填写的交付内容，要求重新查看确认摘要后操作。即使旧版和新版提交发生于同一时间，递增版本也能发现冲突。

上一次完成请求因网络重试而重复提交时，若版本恰为完成前版本、最后操作仍为完成且交付内容完全相同，则返回同一完成结果，不重复记录；更正后的旧完成请求不能覆盖新结果。

用户提交接口也支持可选 `expected_revision`，SDK 共享表单会携带当前版本，防止多页面或多设备使用过期资料覆盖更新。单条记录读取沿用管理密钥或用户会话鉴权。后台 `search` 支持按完整记录编号精确匹配（忽略字母大小写），个人详情展示完整编号并提供复制入口。

管理台版本一致时，点击“保存交付并完成”或“确认领取并核销”直接完成，不再二次确认。只有提交时发现版本变化，才刷新并展示最新奖品、记录编号、收件资料及交付内容的核对摘要；状态仍允许交付时，点击“确认本次交付”重试。若已完成或被退回，则展示最新状态，不允许继续完成旧操作。
