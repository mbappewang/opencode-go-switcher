# OpenCode 客户端 OpenCode Go 账号切换插件 — 设计文档

日期：2026-12-16
状态：待确认

## 意图与背景

把 DSH 插件里的「大号/小号 OpenCode Go 手动全局切换 + 三档额度/重置时间展示」体验带到 OpenCode 桌面客户端（V2，当前 2.5.1）。

与 DSH 不同，OpenCode 已原生支持多账号凭据：
- `OpenCode`（integrationID `opencode`）集成下已保存 `大号`、`小号` 两个 OAuth 凭据（`opencode auth list --format json` 可见，当前激活 `小号`）。
- 服务端插件 API：`ctx.integration.get/list`、`ctx.integration.connection.active/resolve`，以及 `ctx.credential.activate({ credentialID })` 可直接切换激活凭据；事件 `credential.switched`、`credential.updated`、`integration.updated` 可订阅。
- GUI 插件 API（`@opencode/plugin/gui`，实验性）：`ComposerPill`（输入框上方胶囊行）、`SettingsPage`、`Command`、`Slot` 等。
- Go 额度接口用两个账号的凭据实测均返回 200：大号 月 100% 已限流；小号 5h 9% / 周 9% / 月 4%。

## 目标

- 在 OpenCode Desktop 输入框上方显示一排状态胶囊：当前账号（如 `Go · 小号`）+ 5 小时 / 每周 / 每月百分比，5 小时与每周附重置时间（沿用 DSH 插件的格式与风格）。
- 点击账号胶囊弹出账号菜单，可一键切换大号/小号；另有刷新额度与打开设置页入口。
- 设置页完整展示每个已存账号：标签、邮箱、workspace 名称、当前徽标、三档额度条/状态/完整重置时间、切换/刷新按钮。
- 提供命令面板命令（切换到指定账号、刷新额度）。
- 账号切换复用 OpenCode 原生凭据与激活机制，不修改/复制 OpenCode 的凭据存储；不重启、不重登，切换后所有会话后续请求走新账号。
- 新账号绑定/重新登录复用 OpenCode 自带账号管理（如 `opencode auth login`），插件不重复实现设备码登录。

## 非目标

- 不实现账号登录/绑定/删除 UI（OpenCode 原生账号管理负责）。
- 不出 TUI 插件（第一阶段只做 Desktop GUI + Server；Server RPC 可被其他客户端复用）。
- 不做 429 自动切换、按会话选择账号、额度告警通知。
- 不修改 OpenCode 本体或凭据数据库。

## 约束

- OpenCode 2.5.1，插件 API V2；GUI API 为实验性（`./gui-experimental`），只使用文档化公开 API。
- 目标账号来源：integrationID `opencode` 下 `type === "credential"` 的连接（当前为大号/小号 `method: oauth`）；忽略 `env` 连接。凭据 token 只在 Server 进程内使用，不通过 RPC 返回、不写日志。
- 额度接口：`GET https://opencode.ai/inference/go/v1/usage`，`Authorization: Bearer <token>`，有 `metadata.orgID` 时附 `x-opencode-org-id`；返回 `rolling/weekly/monthly` 的 `{status, percent, resetsAt}`。Host 侧 8 秒超时，按账号缓存 60 秒。
- 5h / weekly 胶囊重置时间本地化短格式：当天 `HH:mm`，跨天 `M/D HH:mm`；悬停 title 显示完整本地日期时间；月胶囊仅显示百分比（与 DSH 一致）。
- GUI 文案走插件 `i18n`（至少 `en`、`zh`），图标用原创 16px SVG（currentColor）。
- 凭据状态分类：`ok` / `rate_limited`（任一窗口 rate-limited 或 percent ≥ 100）/ `needs_login`（401）/ `no_subscription`（403）/ `error`（网络或 5xx，保留旧缓存并标 stale）；未绑定/不可用不显示为正常。

## 方案选择

已与用户确认采用 **方案 1：复用 OpenCode 原生凭据 + GUI 插件**。

- 方案 1（选中）：Server 端通过 OpenCode 原生 integration/credential API 列账号、读额度、调用 `credential.activate` 切换；GUI 用 `ComposerPill`、`SettingsPage`、`Command` 复刻 DSH 体验；绑定/重登录交给 OpenCode 自带账号管理。
- 方案 2（否）：插件自管两套 token 与设备码登录弹窗；与 OpenCode 自带的凭据库/激活状态形成两套状态，容易不同步，不采用。
- 方案 3（否）：仅命令/无 GUI 常驻展示；不符合「方便切换 + 常驻额度」的目标。

## 详细设计

### 项目与包结构

目录：`~/dev/opencode-go-switcher`，包名 `opencode-go-switcher`。

```
package.json            # exports: "." → ./src/index.ts, "./gui-experimental" → ./dist/gui-experimental.cjs, "./rpc" → ./src/rpc.ts
vite.config.ts          # defineConfig({ plugins: [gui()] })
tsconfig.json / tsconfig.gui.json
src/index.ts            # Server 入口：Plugin.define({ id: 'opencode-go-switcher', setup })
src/rpc.ts              # Rpc.define 契约（status / switchAccount / refresh / changed 事件）
src/server/accounts.ts  # 从 ctx.integration 提取账号、active、token、元数据；activate 封装
src/server/usage.ts     # 额度请求、归一化/状态分类、60s 缓存、stale 回退
src/server/service.ts   # 编排：status/switchAccount/refresh、事件订阅、并发去重
src/gui.tsx             # GUI 入口：Plugin.define({ icons, i18n, setup })，dist 由 vite 构建
src/gui/                # 可选拆分：pills.tsx / settings.tsx / format.ts / i18n.ts
src/**/*.test.ts        # node --experimental-strip-types --test 单测
README.md
```

- 构建/开发依赖（devDependencies）：`@opencode/plugin`（匹配 2.5.1）、`solid-js`、`vite`、`vite-plugin-solid`、`typescript`、`@types/node`；GUI bundle 由 `vite build`（`@opencode/plugin/gui/vite` preset）输出单个 CJS 到 `dist/gui-experimental.cjs`。Server 部分为 ESM TypeScript，由 OpenCode 服务端直接加载（与 `opencode-limits-go` 同模式）。
- 本地加载：在 `~/.config/opencode/opencode.jsonc` 的 `plugins` 加入本地目录绝对路径（或复制到 `~/.config/opencode/local-plugins/` 后引用）；配置变更实时生效，构建后 GUI 自动重载。

### Server 行为

**RPC 契约**（`src/rpc.ts`，JSON Schema）：
- `status({ force?: boolean }) -> Status`
- `switchAccount({ credentialID: string }) -> { state: Status }`，errors：`not_found`、`switch_failed`
- `refresh({ credentialID?: string }) -> { state: Status }`
- events：`changed({ reason: "credentials" | "usage" | "switched" })`
- `Status = { activeCredentialID: string | null, accounts: Account[] }`
- `Account = { id, label, email, orgName, active: boolean, credential: "ok"|"needs_login"|"unavailable", usage: null | { status: "ok"|"rate_limited"|"needs_login"|"no_subscription"|"error", limited: boolean, windows: null | { rolling, weekly, monthly }, fetchedAt: number|null, stale: boolean } }`（每个 window `{status, percent, resetsAt}`；绝不含 token）。

**账号枚举**：
- `ctx.integration.get({ integrationID: "opencode" })` 取 `connections` 中 `type === "credential"` 的项；`ctx.integration.connection.active("opencode")` 取当前激活连接（`type === "credential"` 时记录其 `id`）。
- 对每个连接调用 `ctx.integration.connection.resolve(connection)` 取凭据值：OAuth 取 `access`（及 `metadata.email/orgName/orgID`）；key 取 `key`；解析失败标 `credential: "unavailable"`。标签取连接 `label`（回退 email/`Account`）。
- 只读列出，不修改连接；`opencode` 以外的集成忽略。

**额度加载**：
- 对每个可用账号：`GET https://opencode.ai/inference/go/v1/usage`，头 `Authorization: Bearer <token>`（+ `x-opencode-org-id: metadata.orgID` 如存在），8 秒超时。
- 归一化并分类（同约束）；`ok`/`rate_limited`/`no_subscription` 结果缓存 60 秒（按 credentialID）；`needs_login` 也缓存以避免轮询风暴；`error` 时若有旧成功结果返回 `{...old, stale: true}`，否则 `{status:"error", windows:null, fetchedAt:null, stale:false}`。
- `status({force:true})` 与 `refresh` 忽略缓存重查；同一时刻合并重复刷新请求，避免并发打爆接口。
- 不主动刷新凭据 token：OpenCode 原生负责 token 生命周期；若查询返回 401，标 `needs_login`，提示用户在 OpenCode 账号管理中重新登录/或切换到该账号后由 OpenCode 处理。

**切换**：
- 校验 `credentialID` 存在于当前 `opencode` 凭据连接中，否则返回 `not_found`。
- 调用 `ctx.credential.activate({ credentialID })`；失败返回 `switch_failed`。
- 成功后清除该账号额度缓存并按需刷新，重新组装 `Status` 返回；触发 `changed` 事件（reason `"switched"`）。无需重启，当前与后续会话的下一次模型请求使用新激活账号。

**事件与生命周期**：
- 订阅 `ctx.event.subscribe({ types: ["credential.switched","credential.updated","integration.updated","config.updated"], signal })`；仅处理 integrationID 为 `opencode`（或缺少该字段）的事件：清缓存、向订阅者发 `changed`（reason `"credentials"`/`"switched"`），后台刷新额度。
- `setup` 返回清理函数：中止订阅、取消计时器/进行中的请求。插件卸载时清理。
- 错误信息不含 token；日志仅记录错误类别/标签。

### GUI 行为

**声明**：`Plugin.define({ icons: { switcher }, i18n: { en, zh }, setup(ctx) })`；`setup` 里通过 `ctx.client.rpc(Switcher)` 访问服务端（调用时读取 `ctx.client`，因为服务端重启后会变化），订阅 `rpc.events.on("changed", ..., { signal: ctx.signal })`；状态用 Solid signals；启动时取一次 status，之后 60 秒轮询（页面不可见时暂停/跳过）、窗口重新可见/focus 时（限频）刷新、每次切换/刷新后更新；用 `onCleanup` 清理定时器/订阅。若 RPC 不可用，胶囊显示 `Go · 暂不可用`，不崩溃。

**输入框上方胶囊（`ctx.add(ComposerPill, ...)`，多个独立胶囊）**：
1. 账号胶囊（id `account`，order 100）：`Go · 小号`（激活账号标签；无激活显示 `Go · 未登录`；加载中 `Go · 加载中…`）；图标为自定义 switcher 图标，`tone`：正常无/成功，限流=warning，需登录/错误=danger。`rows`：
   - 每个已存账号一行：label `小号 · 当前` / `大号`，detail 为该账号额度摘要（如 `5h 9% · 周 9% · 月 4%`，限流显示 `月 100% 已限流`，需登录显示状态），tone 对应当前/告警，run=切换到该账号（当前账号行点击仅刷新/无操作）。
   - `刷新额度` 行（run=refresh all）。
   - `账号设置` 行（run=`ctx.layout.settings(ctx.id)` 打开本插件设置页）。
   - 没有已存账号时 rows 提供 `打开设置`；胶囊显示 `Go · 未登录`。
2. 5 小时胶囊（id `rolling`）：`5h 9% · 重置 18:37`（en：`5h 9% · resets 18:37`），title 完整本地重置时间；达到 100%/rate-limited 时 tone=warning/danger。
3. 每周胶囊（id `weekly`）：`周 9% · 重置 12/22 08:00`（en：`Wk 9% · resets 12/22 08:00`）。
4. 每月胶囊（id `monthly`）：`月 4%`（en：`Mo 4%`），不显示重置时间。
   - 仅当当前激活账号的 usage 有 windows 时显示 2–4；无 windows 时改显示一个状态胶囊（如 `需重新登录` / `无 Go 订阅` / `额度暂不可用` / `数据可能已过期`，限流则仍显示三档百分比并用警示 tone）。
   - 若某版本宿主限制一个插件只能注册一个 ComposerPill，降级为 `Slot`（`session.header`）渲染同样内容的四个胶囊；实现时先验证多 pill。
   - 文案/时间格式随 `ctx.locale.locale()` 变化（在 `show` 中调用 `ctx.t` 与本地化时间函数）。

**设置页（`ctx.add(SettingsPage, ...)`，id `opencode-go-switcher`，title `OpenCode Go 账号`，icon=switcher）**：
- 用 `ctx.ui.SettingsLayout` + `SettingsSection`（以及宿主 Button/Switch/Tooltip 等）呈现：
  - 每个账号卡片/行：标签（大号/小号）+ 当前徽标、邮箱、workspace；三档额度进度条 + 百分比 + 状态徽标（正常/已限流/需重新登录/无 Go 订阅/暂不可用）+ 完整本地重置时间；stale 提示；操作按钮：`切换到此账号`（当前禁用；切换中 busy）、`刷新`；错误内联显示。
  - 底部：上次更新时间 + `全部刷新`；提示文案：新增账号/重新登录请使用 OpenCode 自带账号管理（或终端 `opencode auth login`）。
- 视觉使用宿主设置页组件/主题变量；支持浅色/深色与窄窗口（卡片纵向堆叠）。

**命令（`ctx.add(Command, ...)`，响应式 `() => item`）**：
- 每个已存账号一个命令：`切换到 OpenCode Go：<label>`（en：`Switch OpenCode Go account: <label>`），run 调 `switchAccount`；成功后 `ctx.toast.show({ variant: "success", title: ... })`，失败 error toast。命令 id 用稳定后缀（按 credentialID 或索引/规范化名称），随账号列表变化重建。
- `刷新 OpenCode Go 额度` 命令（run refresh）。
- 命令在 status 未加载/无账号时禁用或隐藏（`enabled` 响应式）。

**错误与反馈**：切换成功/失败用宿主 toast；刷新按钮 busy；加载/失败不显示成正常额度；不在前端拼英文原始错误（服务端返回 code/类别，前端走 i18n 文案）。

### 安全

- OAuth/key token 只在 Server 内存中用于请求 usage 接口，不写入 RPC 响应、GUI 状态、日志或磁盘。
- GUI 仅收到 credentialID、label、email、orgName、额度数值/时间/状态码。
- 不调用删除/修改凭据接口；只调用 `ctx.credential.activate`。
- 错误文本不包含响应体原文中的敏感字段。

## 验证计划

- 单测（`node --experimental-strip-types --test`）：
  - `usage.test.ts`：normalize/分类（ok/rate_limited/401/403/5xx/网络）、缓存 TTL、force、stale 回退、header 组装、无 token 泄露。
  - `accounts.test.ts`：从 integration.get/active/resolve 提取账号、标签/邮箱/org、oauth 与 key 取值、activate 成功/not_found/失败映射。
  - `service.test.ts`：fake ctx（integration/credential/event/rpc.register）下 status、switchAccount（清缓存、emit changed）、refresh、事件触发缓存失效、重复请求去重、清理函数中止订阅。
- 构建/类型：`npm run typecheck`（tsc 两份 tsconfig）与 `npm run build`（vite 产出 `dist/gui-experimental.cjs`）通过。
- 安装到本机 OpenCode：把本地目录加入 `~/.config/opencode/opencode.jsonc` 的 `plugins`；确认服务端插件加载（日志/命令/RPC 可调用）与 GUI 胶囊出现（如桌面窗口未自动加载，确认是否需要重载/重启，并如实记录）。
- 端到端：用插件 RPC 切换到 `大号`，确认 `opencode auth export` 的 active 标志变为大号且 `opencode auth list`/后续请求走大号；再切回 `小号` 恢复现场（或按用户当前激活状态恢复）；验证状态显示大号月 100% 已限流、小号正常、5h/周胶囊带重置时间、三档百分比正确；验证设置页切换/刷新、toast、命令面板命令、窗口变窄布局。
- 视觉/UX：请用户确认桌面窗口内胶囊与设置页观感；做一次代码级/可用的 UX 审查并修复确认的问题。

## 留给实现阶段决定

- `ctx.ui` 具体可用组件与主题变量名（以安装的 `@opencode/plugin` 类型和运行页面为准）。
- 多 ComposerPill 是否被宿主支持（不支持则降级 Slot 方案）。
- 命令 id 规范化与命令数量上限处理。
- 轮询/可见性细节与时间格式边界（跨年/无效日期）。
