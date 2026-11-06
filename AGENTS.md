# AGENTS.md

Vivarium / 活体台是独立、本地优先的 Agent 会话观测台。Claude Code / Codex 通过原生 Hooks 接入；Paseo 控制和 Magpie 用量均为可选来源。默认不采集正文、不修改模型配置。技术栈为 TypeScript ESM、pnpm workspace、Hono、better-sqlite3、React 19、Vite 6、Zod。

## 开工与资料

- 先读本文件、`README.md`、`CONTRIBUTING.md`，再按修改范围读下方专题文档。现有实现以代码与测试为准；README 中的早期里程碑、`docs/roadmap.md` 和 `docs/superpowers/` 的设计/计划不等于当前功能。
- 开工先检查 `git status` 与当前分支。保留已有未提交和未跟踪文件，不覆盖、清理或顺手提交其他工作。
- 分支按 `CONTRIBUTING.md`：从 `main` 或维护者正在协作的 milestone 分支开展工作。不要套用其他仓库的 dev 集成分支规则。
- 行为或协议变化时同步对应文档；本文件保留稳定边界和代码入口，不记录临时排障过程、个人绝对路径或凭证。

## 代码地图

| 位置 | 职责与入口 |
| --- | --- |
| `packages/schema/src/index.ts` | Zod 事件、transcript、handoff、插件及 scene 契约；共享类型源头 |
| `packages/sdk/src/index.ts` | `VivariumClient`：校验并批量 POST 事件，处理 bearer token |
| `packages/api/src/index.ts` / `server.ts` | 开发 API / 单进程本地服务（Web、API、SSE、队列采集） |
| `packages/api/src/connectors.ts` / `collector.ts` / `magpie.ts` | 能力声明与显式绑定分发、本地队列、可选 Magpie 汇总 |
| `scripts/vivarium.mjs` / `scripts/lib/` | 独立 CLI、原生元数据 Hook、配置预览/安装/卸载/诊断 |
| `packages/api/src/app.ts` | Hono 路由、认证、输入解析与控制来源检查 |
| `packages/api/src/store.ts` / `migrate.ts` | SQLite 事件及聚合读写、状态、归档、连接、命令记录和增量迁移 |
| `packages/api/src/router.ts` / `lines.ts` / `brain.ts` | 产品线定义、轻路由、进展摘要及建议 |
| `packages/api/src/paseo.ts` / `adapters/paseo/bridge.mjs` | 显式连接与控制服务、通过已安装 Paseo 客户端执行的子进程桥 |
| `packages/api/src/handoff.ts` | 生成上下文包及手动接续提示 |
| `packages/web/src/Workspace.tsx` | 主界面；`App.tsx` 只挂载 Workspace |
| `packages/web/src/components/` | 产品线/会话列表、场景、回放、handoff、连接与控制面板 |
| `packages/web/src/lib/sessionState.ts` / `worldState.ts` | 会话状态及产品线展示状态；避免组件各自推断 |
| `packages/web/src/api/` / `hooks/usePoll.ts` | API 客户端与前端类型；`api/live.ts` 共享 SSE，usePoll 刷新与轮询兜底 |
| `packages/web/src/plugins/` | 插件目录、加载、激活与语义图标；主题变量在 `theme/skin.ts` |
| `adapters/{claude-code,grok-bot,paseo}/` | harness 事件上报及 fixtures；旧 Paseo mock/poll 与真实控制桥不同 |
| `plugins/` | 插件源文件；`scripts/` 放校验、测试与 smoke 脚本 |

## 运行与验证

环境声明为 Node.js 20+，包管理器固定 `pnpm@9.15.0`。使用 pnpm 和现有 lockfile。以下命令从仓库根运行：

```bash
pnpm install
pnpm typecheck
pnpm dev:api   # 默认端口 8787；GET /health
pnpm dev:web   # 默认端口 5173；/v1 和 /health 代理到 API
```

- schema / SDK 的 exports 指向 `dist`，首次运行前需要构建。根 `pnpm typecheck` 和 `pnpm test` 会先构建两者；单独跑子包命令时不要遗漏这一前提。
- API 从进程环境读取配置，**不会自动加载 `.env`**。示例见 `.env.example`；Web 配置见 `packages/web/.env.example`，由 Vite 加载。
- 独立运行：`pnpm build && pnpm start` 或发行目录的 `node scripts/vivarium.mjs start`，单进程服务 8787，CLI 默认数据目录 `~/.vivarium`，`--data-dir` / `VIVARIUM_HOME` 控制队列和数据库目录。接入与启动须使用同一目录。开发 API 的 `VIVARIUM_DB_PATH` 默认是 **API 进程 cwd** 下的 `data/vivarium.db`；`pnpm dev:api` 在 API 子包运行，不能假定数据库就在仓库根 `data/`。需要固定位置时显式设置路径。
- API `PORT` 默认 8787。`VIVARIUM_URL` 是上报端目标；Web 用 `VITE_VIVARIUM_URL`，未配置时走同源开发代理。
- `VIVARIUM_TOKEN` 未设时 API 不校验 bearer token；浏览器对应 `VITE_VIVARIUM_TOKEN`。控制路由的 Origin 检查不能替代认证。独立服务明确绑定回环并校验 Host；开发 API 可用 `VIVARIUM_HOSTNAME` 显式覆盖。同源请求可操作，跨源只接受已配置来源。独立 Web 的访问令牌在接入面板输入、存当前 tab sessionStorage；发行构建不得包含真实 VITE token。

| 命令 | 范围 / 副作用 |
| --- | --- |
| `pnpm typecheck` | 各 workspace 类型检查 |
| `pnpm build` | 递归构建；Web 自动同步插件资源 |
| `pnpm validate` | 插件 manifest、slot、scene 和资源校验 |
| `pnpm test` | API 路由/持久化/控制测试、插件与世界状态测试、Claude hooks 测试 |
| `pnpm --filter @vivarium/adapter-claude-code test:transcript` | transcript parser 测试；根 `test` 未包含此脚本 |
| `pnpm smoke:api` | 临时数据库写入、关闭、重开验证，无需常驻 API |
| `pnpm smoke:api-restart` | 自启临时 API，使用端口 8799，验证 HTTP 与重启持久化 |
| `pnpm smoke:claude` / `pnpm smoke:handoff` | 自启临时 API 与数据库，分别使用端口 8798 / 8796 |
| `pnpm dry-run:claude` / `pnpm dry-run:grok` / `pnpm dry-run:paseo` | **向目标 API 写入演示事件**，并非只打印；先确认 `VIVARIUM_URL` |

代码修改按范围执行检查，PR 前至少按 CONTRIBUTING 跑 `pnpm typecheck`。纯文档修改核对命令、链接与代码即可，不必为了文档启动服务。API 测试采用 `node:test`、临时 SQLite 与注入的 Bridge；真实 AI 回复测试应使用隔离 fixture，勿拿用户正在工作的会话做试发。

## 必须保持的业务边界

### 产品线、事件与状态

- **对外概念为项目/分组与会话**，保留 `Agent` / `agent_id` 存储和 API 名以兼容；新库只有 inbox，个人分组在 `examples/product-lines.json` 显式导入。原生 start 的 `project.key` 按安装实例 + 精确 cwd 生成稳定分组，目录同名不合并；Session = 一次 harness 运行。`session.start.agent_id` 是路由提示，原值保留在 `reported_agent_id` 与事件 payload；`sessions.agent_id` 是实际产品线。
- 路由顺序为 task `#tag` → 明确产品线 ID → task 关键词 → cwd → 可选模型。冲突、低于 0.6 或无可靠结果进入 `inbox`。已归档产品线不可作为新路由目标，`inbox` 不可归档；模型等待后提交前还会复查目标。
- 手动 reassign 设置 `agent_locked`，后续 start 不得覆盖。Brain 只产出 summary / nudge / reassign / handoff 建议，不自动向 harness 发命令。
- `events` 追加保存经 schema 校验的事件，路由不能改写事件中的原始 agent hint。会话元数据是聚合视图；turn 按事件 ID 排序，step 按 `step_id` 合并为最新状态。
- `running` / `paused` / `waiting_input` 来自显式状态。普通心跳、日志、turn 和重复 start 不清除暂停/等待；终态优先，迟到状态不能重开已结束会话。
- UI 中 running 超过十分钟无活动显示 `quiet`，不推断为等待授权。产品线 `running_count` 统计未结束会话，不能直接当作正在运动的动物数量。
- SQLite 开启 WAL，迁移集中在 `migrate.ts`，当前到 v5（event_id 去重、connector_id + remote_id 唯一绑定，旧 v4 连接迁移为 paseo）。后续结构变化用增量迁移并验证旧数据，不通过删除真实数据库“修复”。

### 原生接入与连接器

- `app.ts` 不直接依赖 Paseo；`server.ts` 装配可选实现，`ConnectorRegistry` 按已验证的 connector_id 分发控制，不按遥测 harness 授权。UI 按能力展示按钮。
- 新原生 Hooks 为 `scripts/lib/native-hooks.mjs`：只写本地有界队列、不联网、不读 transcript、不输出模型上下文，始终退出 0；collector 串行入库后删文件，event_id 保证重投幂等。Stop=paused；SessionEnd=unknown，不能当任务成功。SessionEnd 后 resume 新建 run，compact 保持身份。队列/锁限制与丢弃行为见 docs/native-integrations.md。
- 安装默认预览，`--apply` 备份并合并 JSON；卸载只删完全匹配的自有条目，保留第三方及用户后改设置。Codex trust 通过宿主 `/hooks` 正常审阅；用户明确授权代操作时，可核对来源与命令后代为完成，仅限已授权条目，禁止直接改写信任记录或使用跳过信任参数。测试默认使用临时 home/project；用户明确授权真实接入验收时可按指定范围操作，不扩大到全局配置。
- Magpie 只读本机 discovery + usage 汇总，不代理请求、不改供应商、不返回原始账户/会话列表，不推断生命周期。
- 发行归档由 `pnpm package:release` 生成，含原生 SQLite，限定平台/架构/Node ABI；未验证的平台、桌面签名安装包、公共发布不能写成完成。

### Paseo 控制与 handoff

- 上报 adapter 是遥测通道；只有显式连接接口核验 remote ID 后建立的绑定才有控制能力，不能凭 harness 名或 session ID 自动赋予权限。
- `paseo.ts` 经 `bridge.mjs` 使用已安装的 Paseo 客户端；默认发现支持 Windows 及 macOS `/Applications/Paseo.app`（用 Helper executable）；macOS Paseo 0.14.0 已实测只读连接，真实发送仍只用 fixture 验证。其他安装位置/系统需配置 `VIVARIUM_PASEO_EXECUTABLE` / `VIVARIUM_PASEO_CLIENT`，可选 `VIVARIUM_PASEO_HOME`，兼容性要实测，不能把旧 mock `/v1/runs` 当真实协议。
- 子进程使用 stdin JSON、`shell: false`；用户文本不得拼入 shell。daemon 凭证留在服务端。
- 控制 POST 使用 `X-Vivarium-Control: 1`；浏览器带 Origin 时须匹配 `VIVARIUM_CONTROL_ORIGINS`，默认允许同源及 localhost/127.0.0.1 的 5173 开发来源。保留 token 校验。
- 命令用持久化 `command_id`、会话和内容指纹去重；送达不明记录 `unknown`，不得自动重试。`sent` 表示上游确认接收，不表示模型工作完成。
- 问题/权限响应绑定精确 request ID 和上游 action；普通文本回复不等于批准待处理请求。
- 本地归档只改变可见性和统计，不停止/归档远端 AI、不删除事件；新遥测不会自动恢复本地归档。
- `GET /v1/live` 用 bearer header 认证，发送 `ready/change/heartbeat` 空数据通知，不接受 URL token。前端共享一个流，连接/重连刷新现有 REST 视图，连接时 60s 校准、断开恢复原轮询；在途读取期间的变化会补一次刷新。服务端合并 50ms 内通知、每 15s 心跳，客户端静默 45s 重连。通知仅限当前 API 进程；相同 Paseo 快照/错误不广播，避免刷新循环。
- 后台每五秒同步未归档连接；真实对话是最近 60 条投影项的可替换快照，与事件 transcript 分开，不能宣称完整归档。
- Handoff 当前是上下文 JSON 与 `resume_prompt` 的手动接续 PoC；不自动启动目标 harness，也不等同于 Paseo 回复通道。

### 插件、展示与 adapters

- `plugins/` 是资源源头；Web `predev` / `prebuild` 复制到被忽略的 `packages/web/public/plugins/`。修改源文件，勿改生成目录；新增包需登记 `PLUGIN_CATALOG`。
- scene 是声明式展示，不能执行脚本或改变业务状态；资源路径限制在插件包内。UI 通过语义键取资源，避免硬编码某个皮肤的路径。
- 默认 Zoo World 每产品线一行、每 session 一只动物，session ID 保持身份；空产品线不虚构动物，展示暂停只影响动画，并尊重 reduced-motion。
- 插件切换完整替换贡献，最新请求优先；失败时保留可用的内置主题/列表降级，不让旧异步加载覆盖新选择。
- Claude hooks 必须 fail-soft、退出 0，上报不可打断原会话。Stop 表示 paused；waiting_input 仅由明确权限通知等信号产生。`adapters/claude-code/tools/` 是保留的旧 HTTP/正文适配器，和新原生接入不能同时安装。
- 新 adapter 复用 SDK/schema，提供 README 和可控演示数据。事件须脱敏，避免上传密钥、`.env` 内容和私人路径。

## 修改约定与文档入口

- 保持 TypeScript strict 与 ESM 风格；NodeNext 子包沿用源码中的 `.js` 相对导入。复用现有 schema、store、服务与状态函数，不另建平行模型。
- 改事件契约时检查 schema、SDK、adapter、存储与前端类型；改 API 响应时同步 `packages/web/src/api/`。
- 不提交 token、真实对话数据库、个人路径、`node_modules`、`dist` 或生成插件目录；遵守 `.gitignore` 与 `SECURITY.md`。
- 原生安装、隐私、兼容性与发行：`docs/native-integrations.md`。
- 总体结构：`docs/architecture.md`；事件/存储/路由：`docs/event-schema.md`、`docs/storage.md`、`docs/routing.md`。
- 控制/接续：`docs/session-control.md`、`docs/handoff.md`；插件：`docs/plugins.md`；上报：`docs/adapters.md` 与各 adapter README。
- 云端 D1/R2、远程签名插件注册中心、ZIP 安装等属于后续方向，勿写成已实现。
