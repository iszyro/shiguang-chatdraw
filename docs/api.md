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
| GET | `/api/admin/records` | 参与记录分页，支持 `campaign_id`、`status`、`search`（用户 ID） |
| POST | `/api/admin/records/{id}/claim` | 核销中奖记录，重复操作安全 |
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

成功创建返回 HTTP 201 和活动对象；更新返回 HTTP 200。草稿查询中的库存为计划库存，发布后为实际余额，`inventory` 以奖项 ID 为键。状态操作和核销成功返回 `{"ok":true}`。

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
