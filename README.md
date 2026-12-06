<div align="center">

<img src="docs/assets/logo.svg" alt="拾光 ChatDraw Logo" width="128" height="128" />

# 拾光 ChatDraw

[![Go](https://img.shields.io/badge/Go-1.25%2B-00ADD8.svg)](https://go.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB.svg)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6.svg)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-336791.svg)](https://www.postgresql.org/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED.svg)](https://www.docker.com/)

**与 Agent 对话，设计、发布并管理你的抽奖活动**

[快速开始](#运行) · [使用说明](#使用) · [API 文档](docs/api.md) · [模板与 SDK](docs/h5-templates.md)

</div>

拾光 ChatDraw（`shiguang-chatdraw`）是一个抽奖活动项目。“拾光”取“拾起美好时光”的意思，适合节日抽奖、会员回馈等场景。

与 Agent 对话，让活动构想与视觉风格逐步呈现为页面，并在交流中打磨细节。配合抽奖配置、活动发布和奖品核销，在一个项目里完成活动页面制作和日常管理。

项目包含运营管理台和移动 H5：管理台用来创建活动、配置奖品与领奖字段、查看资料和处理交付；H5 用来登录、抽奖或报名、提交领奖资料及查看交付结果。

后端使用 Go + PostgreSQL，管理端使用 React。支持即时抽奖和定时开奖，并处理库存、参与次数限制和重复请求。

## 运行

### Docker Compose

需要安装 Docker 和 Docker Compose 插件。应用、前端构建和 PostgreSQL 均在容器中运行。

```sh
cp .env.example .env
# 编辑 .env，设置 POSTGRES_PASSWORD 和 ADMIN_API_KEY
# 本地体验保留 AUTH_DEV_LOGIN=true；使用微信登录时配置 WECHAT_APP_ID、WECHAT_APP_SECRET
# 已有 .env 时，请补充 POSTGRES_PASSWORD
docker compose up --build -d
```

- 管理端：<http://localhost:8080/>，输入 `.env` 中的 `ADMIN_API_KEY`。
- H5：<http://localhost:8080/h5>。

启动时自动创建或升级数据表。容器内通过 `postgres:5432` 连接数据库，无需配置 `DATABASE_URL`；宿主机访问数据库使用 `127.0.0.1:55432`。此方式的应用端口固定映射至宿主机 `127.0.0.1:8080`，不使用 `.env` 中的 `HTTP_ADDR`。

```sh
docker compose logs -f app  # 查看应用日志
docker compose down         # 停止服务，保留数据库卷
```

修改代码后重新执行 `docker compose up --build -d`；修改环境变量后执行 `docker compose up -d`。

### Bash

需要 Go 1.25+、Node.js 22.12+、pnpm 10.17.0、Make 和 PostgreSQL 17+。可通过 `corepack enable` 启用 pnpm，前端的 `packageManager` 字段固定使用版本。先在 PostgreSQL 创建数据库和有建表权限的账号，然后配置连接：

```sh
cp .env.example .env
# 编辑 DATABASE_URL、ADMIN_API_KEY
# 本地体验保留 AUTH_DEV_LOGIN=true；使用微信登录时配置 WECHAT_APP_ID、WECHAT_APP_SECRET
pnpm --dir web install --frozen-lockfile
make dev-api
```

`make dev-api` 会读取 `.env`，后端默认监听 28080，启动时自动创建或升级数据表。另一终端执行：

```sh
make dev-web
```

- 管理端：<http://localhost:5173/>，输入 `.env` 中的 `ADMIN_API_KEY`。
- H5：<http://localhost:5173/h5>。

手机可通过局域网 IP 访问。构建静态资源后，也可仅启动 Go 服务，同时提供管理端与 H5：

```sh
pnpm --dir web run build
make dev-api
```

此时管理端地址为 `http://服务器IP:28080/`，H5 地址为 `http://服务器IP:28080/h5`。修改 Go 代码或环境变量后需重启后端。

两种方式的活动分享路径均为 `/h5/campaigns/活动UUID`，管理端活动详情提供「H5参与页」入口。

## 使用

在管理端创建活动、配置奖品并发布。即时活动按奖品和未中奖权重抽样，售罄奖项不重新分配概率。定时活动每人报名一次，到开奖时间自动分配名额。活动规则发布后锁定。每场活动可独立配置 HTML 模板，发布时静态化到 `WebDir/h5/campaigns/{id}.html` 并锁定页面；管理台提供默认模板填入和模拟预览。详见 [H5 活动模板](docs/h5-templates.md)。

H5 使用微信登录或开发体验登录建立的会话参与。每次参与携带唯一 `Idempotency-Key`，响应丢失时使用原键重试。接口说明见 [API](docs/api.md)。

## Chat Design 对话设计模板

在活动编辑器填写活动设置和奖品后，打开「页面模板 → Chat Design · 对话设计模板」。先在侧边栏「设置 → AI 供应商与模型」中配置 OpenAI（含兼容接口）或 DeepSeek 的 Base URL、API Key、模型列表和默认模型，然后分别选择供应商与模型，描述页面风格和布局，例如「奖品改成可横向滑动的卡片」。支持继续对话修改已有模板。对话区仅选择已配置的供应商和模型，输入框底部发送消息；Enter 发送，Shift + Enter 换行。左侧完整区域用于 Chat Design，右侧在「预览 / 源码」之间切换，模板编辑与替换操作集中在右侧。

前端提交的配置保存在 PostgreSQL，保存后立即生效，重启后保留，管理员共享使用。API Key 不会回显或存入浏览器存储；编辑时留空保留现有密钥，勾选「清除已保存的密钥」可删除。支持启用或停用供应商，每家可设置 1～30 个模型。修改配置记录审计日志，日志不包含密钥。点击「测试连接」可在保存前验证当前接口地址、密钥和默认模型；密钥留空时复用已有密钥。测试通过最小模型请求完成，会产生少量模型调用用量，限时 10 秒，显示结果和耗时，且不会保存配置。

后端先由模型判断意图：问答和方案讨论直接回复简洁文字，只有明确要求生成或修改页面才执行模板流程。聊天与生成共用最近 20 条对话上下文。生成时使用 Eino Chain 编排真实处理步骤，通过 SSE 展示「正在查看活动类型」「正在查看奖品」「正在查看当前模板与设计要求」「正在生成页面模板」「正在校验模板与预览兼容性」。生成过程在聊天中以小字 tip 逐条展示步骤，当前步骤带轻量加载指示，支持随时停止；不展示状态卡、计时、阶段条或字符计数。校验通过后自动填入编辑器并更新移动预览，可撤销替换；生成期间可继续输入和发送补充想法，补充消息进入同一任务，通过原 SSE 连接继续返回一个最终结果。发送后保留输入焦点与未发送的新草稿；最后保存草稿以保留模板。生成不会自动保存或发布活动。预览区的「手机预览」可生成有效期 1 小时的临时链接和二维码，支持复制及手机扫码。链接展示生成时的页面快照，修改后可重新生成；不含管理密钥，全部抽奖操作均为模拟。临时快照仅保存在服务内存中，重启服务后失效。对话只保留在当前编辑器内，关闭或刷新后清空，最多带入最近 20 条消息。

也可使用 `.env` 为尚未在前端保存配置的供应商提供初始值；修改环境变量后重启后端（Docker Compose 使用 `docker compose up -d`）：

```dotenv
OPENAI_API_KEY=你的密钥
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
# 或者配置 DeepSeek；两组也可同时填写，在工作台切换
DEEPSEEK_API_KEY=你的密钥
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
```

OpenAI 支持自定义兼容接口的 Base URL 和模型名。API Key 只保留在服务端，活动配置、奖品、当前模板和本轮对话会发给所选模型。生成限时 3 分钟，可点击「停止生成」取消；失败保留原模板。生成期间更改活动配置或源码后，需要重新生成才能应用结果。模板校验覆盖大小、Go 模板渲染、页面结构和 SDK 引用，不执行生成的 JavaScript；应用后请在移动预览中验证登录、参与和结果交互。

## 配置

| 环境变量 | 说明 |
| --- | --- |
| DATABASE_URL | PostgreSQL 连接，部署时按环境配置 TLS |
| ADMIN_API_KEY | 管理 API 密钥，至少 24 字节 |
| HTTP_ADDR | 默认 `:28080` |
| DB_MAX_CONNS | 默认 32，范围 2～200 |
| WEB_DIR | 默认 `web/dist` |
| AUTH_DEV_LOGIN | 是否启用开发体验登录，程序默认关闭，示例配置为本地体验开启 |
| WECHAT_APP_ID / WECHAT_APP_SECRET | 微信登录配置，必须同时设置 |
| OPENAI_API_KEY / OPENAI_BASE_URL / OPENAI_MODEL | OpenAI 或兼容接口，默认地址 `https://api.openai.com/v1`、模型 `gpt-4o-mini`；Key 为空时禁用 |
| DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / DEEPSEEK_MODEL | DeepSeek，默认地址 `https://api.deepseek.com`、模型 `deepseek-chat`；Key 为空时禁用 |
| POSTGRES_PASSWORD | Docker Compose 数据库密码，必须设置 |
| POSTGRES_USER / POSTGRES_DB | Docker Compose 数据库账号和库名，均默认 `shiguang_chatdraw` |

独立执行迁移：`make migrate`。`/healthz` 检查进程，`/readyz` 检查数据库。生产环境使用 HTTPS。反向代理应保留原始 `Host`；本机终止 HTTPS 的代理需覆盖设置 `X-Forwarded-Proto: https`。

迁移位于 `internal/infrastructure/postgres/migrations/`：`001_init.sql` 包含身份认证、活动、库存、参与记录、审计和开奖重试字段；`002_design_providers.sql` 增加供应商配置。已有库升级时执行 `make migrate`（Docker 启动会自动迁移），无需清空数据。首次启动使用空数据库；后续启动通过 `schema_migrations` 跳过已执行的迁移。旧开发库使用过此前的迁移时，请新建空库并更新连接配置。

## 测试与压测

```sh
go test ./...
TEST_DATABASE_URL='postgres://账号:密码@localhost:5432/shiguang_chatdraw?sslmode=disable' make test-integration
pnpm --dir web run build
```

数据库集成测试使用独立临时 schema，结束后清理；账号需要创建 schema 权限。未提供测试连接时跳过数据库用例，竞态检查需要 C 编译器。

```sh
cd web
pnpm exec playwright install chromium
ADMIN_API_KEY='你的管理密钥' pnpm run test:e2e
```

浏览器测试默认连接 `http://127.0.0.1:28080`，可用 `E2E_BASE_URL` 修改。管理端测试会创建带 E2E 标记的活动及记录。

```sh
go run ./cmd/loadtest -url http://127.0.0.1:28080 \
  -campaign '活动UUID' -mode scheduled -requests 100000 \
  -concurrency 1500 -report /tmp/shiguang-chatdraw-load-report.json
```

压测和 `make demo` 需要在测试环境开启 `AUTH_DEV_LOGIN=true`，通过开发登录建立用户会话。正式环境请关闭。压测产生真实参与记录，可能消耗库存。即时抽奖使用 `-mode instant`。可选 `make demo` 创建演示活动和参与记录，每次执行会新建数据。

## 维护文档

- [接口说明](docs/api.md)
- [DDD 分层、并发算法与事务边界](docs/architecture.md)

当前未包含自动发货、图片上传、多租户及细粒度管理员角色。
