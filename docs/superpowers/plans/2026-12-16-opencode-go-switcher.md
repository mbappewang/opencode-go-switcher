# OpenCode Go Account Switcher（OpenCode 客户端插件）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 OpenCode Desktop 中复刻 DSH 的 OpenCode Go 账号切换体验：输入框上方显示当前账号与 5h/周/月额度胶囊（5h、周带重置时间），点账号胶囊可切换大号/小号，设置页展示完整账号卡片与额度，命令面板可快速切换。

**Architecture:** OpenCode V2 插件包（Server + GUI + RPC）。Server 端用 OpenCode 原生 `ctx.integration` 列出 `opencode` 集成下已存账号、解析凭据并从 OpenCode Go usage 接口取三档额度（60s 缓存、stale 回退），用 `ctx.credential.activate({ credentialID })` 切换激活账号，订阅 `credential.switched` 等事件；GUI 端用 Solid + `@opencode/plugin/gui` 注册多个 `ComposerPill`、`SettingsPage`、`Command`，通过 `ctx.client.rpc(Switcher)` 调用 Server 并订阅 `changed` 事件。

**Tech Stack:** TypeScript ESM（Server，由 OpenCode 服务端直接加载）、Solid JSX + Vite（`@opencode/plugin/gui/vite` preset，产物 `dist/gui-experimental.cjs`）、Node 内置 `node:test` 单测（`node --experimental-strip-types --test`）、OpenCode 2.5.1 V2 插件 API。

**Spec:** `~/dev/opencode-go-switcher/docs/superpowers/specs/2026-12-16-opencode-go-switcher-design.md`

## Global Constraints

- 目标 OpenCode 2.5.1（V2 插件 API）；`@opencode/plugin` 固定 `2.5.1`；GUI 只通过 `@opencode/plugin/gui` 文档化 API。
- 账号来源仅 integrationID `opencode` 下 `type === "credential"` 的连接；只读解析，不修改/删除凭据；切换只调用 `ctx.credential.activate({ credentialID })`。
- Token 只在 Server 进程内用于 `GET https://opencode.ai/inference/go/v1/usage`；不出现在 RPC 响应、GUI 状态、日志、错误文本、测试快照里。
- RPC 输出避免 `null`：缺省值用 `""`，可选对象/字段缺省即省略；每个 JSON Schema 对象 `additionalProperties: false` 且列出 `required`。
- 额度结果：`{status, limited, windows?, fetchedAt?, stale}`；`windows = {rolling, weekly, monthly}` 每项 `{status, percent, resetsAt}`；状态 `ok | rate_limited | needs_login | no_subscription | error`；`rate_limited` 当任一窗口 `status === "rate-limited"` 或 `percent >= 100`。缓存 TTL 60s（按 credentialID），`force` 忽略缓存；`error` 有旧成功结果时返回 `{...old, stale: true}`，否则 `{status:"error", limited:false, stale:false}`。
- 胶囊格式：账号胶囊 `Go · <label>`；5h 胶囊 `5h 9% · 重置 18:37`（en `5h 9% · resets 18:37`）；周胶囊 `周 9% · 重置 12/22 08:00`（en `Wk 9% · resets 12/22 08:00`）；月胶囊 `月 4%`（en `Mo 4%`）；重置短格式：同一本地日期 `HH:mm`，否则 `M/D HH:mm`；`title` 含完整本地日期时间。文案走 `i18n`（`en`、`zh`）；图标 16px 原创 SVG 使用 `currentColor`。
- 新账号绑定/重新登录复用 OpenCode 原生账号管理，不在插件内实现登录流程；不实现 TUI 部分（第一阶段）。
- 每个任务结束在 `~/dev/opencode-go-switcher` 提交 git；测试脚本 `npm test` 必须全绿。

## Review Focus

1. **RPC 输出 schema 不匹配**：任何字段为 `undefined`/类型不符/包含未声明属性都会被 RPC 校验拒绝（`rpc.invalid_output`）。GUI 必须能处理缺省 `usage`/`windows`/空字符串 email/orgName，Server 必须严格返回 schema 声明的字段。
2. **单个账号 resolve 失败/无 token/过期**：`connection.resolve` 抛错、返回无 token 值或某账号 401 时，status 仍须返回其余账号，并把该账号标为 `unavailable`/`needs_login`，不得整体失败或泄露 token。
3. **切换失败与并发**：`credentialID` 不存在 → `not_found`；`activate` 抛错 → `switch_failed`；切换进行中重复点击/重复事件不得导致缓存损坏或 RPC 事件自激循环（status/refresh 本身不发 changed；只有切换/OpenCode 事件/显式刷新完成发 changed）。
4. **事件订阅与清理**：`ctx.event.subscribe` 迭代器结束/抛错不得产生未处理拒绝；`setup` 返回的 cleanup 必须 abort 订阅、清理 in-flight/缓存计时，重复调用安全；仅处理 `opencode` 集成事件。
5. **宿主 GUI 行为差异**：早期 status 未返回/RPC 不可用时胶囊不能抛错（显示 `Go · 加载中…`/`Go · 暂不可用` 并可恢复）；`ctx.client` 在服务端重启后变化，调用处必须实时读取；多个 `ComposerPill` 若宿主不支持，需按设计降级为 `Slot` 渲染；窗口隐藏时不轮询、恢复可见时刷新。

---

### Task 1: 脚手架、构建工具链、RPC 契约与最小可构建插件

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.gui.json`, `vite.config.ts`, `.gitignore`, `README.md`, `src/rpc.ts`, `src/index.ts`, `src/gui.tsx`, `src/gui/icons/switcher.svg`, `src/manifest.test.ts`

**Interfaces:**
- Consumes: 无
- Produces:
  - 包 `opencode-go-switcher`，exports：`.` → `./src/index.ts`，`./gui-experimental` → `./dist/gui-experimental.cjs`，`./rpc` → `./src/rpc.ts`。
  - `src/rpc.ts` 导出 `Switcher = Rpc.define({ id: "opencode-go-switcher", methods: { status, switchAccount, refresh }, events: { changed } })` 及 RPC JSON Schema 用到的对象（全部 `additionalProperties: false`）。
  - `src/index.ts` 默认导出 `Plugin.define({ id: "opencode-go-switcher", async setup(ctx) {} })`；`src/gui.tsx` 默认导出 `Plugin.define({ icons: { switcher }, i18n: { en, zh }, setup(ctx) {} })`。
  - npm scripts：`test`（`node --experimental-strip-types --test $(find src -name '*.test.ts')`）、`typecheck`（`tsc -p tsconfig.json && tsc -p tsconfig.gui.json`）、`build`（`vite build`）。

- [ ] **Step 1: 写失败测试** `src/manifest.test.ts`

```ts
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const read = (p: string) => readFileSync(join(root, p), "utf8")

test("package manifest declares server, gui and rpc entries", () => {
  const pkg = JSON.parse(read("package.json"))
  assert.equal(pkg.name, "opencode-go-switcher")
  assert.equal(pkg.type, "module")
  assert.equal(pkg.exports["."], "./src/index.ts")
  assert.equal(pkg.exports["./rpc"], "./src/rpc.ts")
  assert.equal(pkg.exports["./gui-experimental"], "./dist/gui-experimental.cjs")
  assert.ok(pkg.scripts.test && pkg.scripts.typecheck && pkg.scripts.build)
  assert.equal(pkg.dependencies?.["@opencode/plugin"], undefined)
})

test("required plugin source and built-in files exist", () => {
  for (const file of ["vite.config.ts", "tsconfig.json", "tsconfig.gui.json", "src/index.ts", "src/gui.tsx", "src/rpc.ts", "src/gui/icons/switcher.svg", "README.md"]) {
    assert.ok(existsSync(join(root, file)), `missing ${file}`)
  }
  assert.match(read("src/gui/icons/switcher.svg"), /^<svg[\s>]/)
  assert.match(read("src/gui/icons/switcher.svg"), /currentColor/)
})

test("rpc contract exports the Switcher definition", async () => {
  const mod = await import("./rpc.ts")
  assert.ok(mod.Switcher)
  const source = read("src/rpc.ts")
  for (const name of ["status", "switchAccount", "refresh"]) assert.match(source, new RegExp(`${name}\\s*:`))
  assert.match(source, /id:\s*["']opencode-go-switcher["']/)
  assert.match(source, /changed\s*:/)
})
```

- [ ] **Step 2: 运行确认失败**：`cd ~/dev/opencode-go-switcher && npm test` → 缺文件失败。
- [ ] **Step 3: 脚手架实现与依赖安装**
  - `git init -b main`（或已存在则跳过），`.gitignore` 写 `node_modules/`、`dist/`、`.DS_Store`。
  - `package.json`：按 Interfaces 写 exports/scripts/files/engines；`devDependencies`：`@opencode/plugin: "2.5.1"`, `solid-js`, `vite`, `vite-plugin-solid`, `typescript`, `@types/node`（`npm install --save-dev` 生成 package-lock 并安装）。
  - `vite.config.ts`：`defineConfig({ plugins: [gui()] })`，`gui` 来自 `@opencode/plugin/gui/vite`。
  - `tsconfig.json`（参考 opencode-limits-go）：`target ES2022`、`module ESNext`、`moduleResolution Bundler`、`strict true`、`skipLibCheck true`、`noEmit true`、`allowImportingTsExtensions true`、`types ["node"]`；include `src/**/*.ts`、`vite.config.ts`，排除 `src/gui.tsx`、`src/gui/**`。
  - `tsconfig.gui.json`：extends `./tsconfig.json`，`jsx: "react-jsx"`、`jsxImportSource: "solid-js"`、`types: ["node", "vite/client"]`；include `src/gui.tsx`、`src/gui/**/*.ts`、`src/gui/**/*.tsx`、`src/rpc.ts`。
  - `src/rpc.ts`：定义并导出 `Switcher`，method schemas 按「Interfaces / 设计文档」：
    - `status`: input `{force?: boolean}`（additionalProperties false），output `Status`：`activeCredentialID: string`, `accounts: Account[]`；`Account` required `[id,label,email,orgName,active,credential]`，可选 `usage`；`Usage` required `[status,limited,stale]`，可选 `windows`,`fetchedAt`；`windows` required `[rolling,weekly,monthly]`；每窗口 required `[status,percent,resetsAt]`；全部 `additionalProperties: false`。`credential` enum `ok|needs_login|unavailable`；`usage.status` enum `ok|rate_limited|needs_login|no_subscription|error`。
    - `switchAccount`: input `{credentialID: string}` required；output `{state: Status}`；errors：`not_found` data `{credentialID}` required、`switch_failed` data `{credentialID}` required。
    - `refresh`: input `{credentialID?: string}`，output `{state: Status}`。
    - events `changed`: schema `{reason: string}` required `[reason]`, additionalProperties false。
  - `src/index.ts` / `src/gui.tsx` 最小 stub（GUI 导入 `switcher.svg?raw` 并在 `icons: { switcher }` 声明）；`src/gui/icons/switcher.svg`：16×16 viewBox、`currentColor`、双向切换箭头原创图标；`README.md` 写一句简介 + 安装/开发命令占位，后续任务补全。
- [ ] **Step 4: 安装依赖并验证**：`npm install`；`npm test` → 3 tests pass；`npm run typecheck` → 通过；`npm run build` → 生成 `dist/gui-experimental.cjs`。
- [ ] **Step 5: 提交**：`git add -A && git commit -m "chore: scaffold OpenCode Go switcher plugin"`。

---

### Task 2: 额度查询与归一化（`src/server/usage.ts`）

**Files:**
- Create: `src/server/usage.ts`, `src/server/usage.test.ts`

**Interfaces:**
- Consumes: 无
- Produces:
  - `export type WindowKey = "rolling" | "weekly" | "monthly"`
  - `export interface UsageWindow { status: string; percent: number; resetsAt: string }`
  - `export interface UsageWindows { rolling: UsageWindow; weekly: UsageWindow; monthly: UsageWindow }`
  - `export type UsageStatus = "ok" | "rate_limited" | "needs_login" | "no_subscription" | "error"`
  - `export interface UsageState { status: UsageStatus; limited: boolean; windows?: UsageWindows; fetchedAt?: number; stale: boolean }`
  - `export function normalizeUsage(payload: unknown): UsageWindows`（缺字段/类型非法抛 `TypeError`）
  - `export function usageLimited(windows: UsageWindows): boolean`
  - `export interface UsageFetchOk { ok: true; windows: UsageWindows }`、`export interface UsageFetchErr { ok: false; kind: "unauthorized" | "no_subscription" | "error" }`
  - `export async function fetchGoUsage(input: { token: string; orgID?: string; fetchImpl?: typeof fetch }): Promise<UsageFetchOk | UsageFetchErr>`：GET `https://opencode.ai/inference/go/v1/usage`，headers `authorization: Bearer <token>`、`accept: application/json`、`user-agent: opencode-go-switcher`，有 `orgID` 时加 `x-opencode-org-id`；`AbortSignal.timeout(8000)`（若可用）；200 → 归一化；401 → unauthorized；403 → no_subscription；其他非 2xx/网络/解析错误 → error；错误对象不携带响应体原文或 token。

- [ ] **Step 1: 写失败测试** `src/server/usage.test.ts`

```ts
import test from "node:test"
import assert from "node:assert/strict"
import { normalizeUsage, usageLimited, fetchGoUsage } from "./usage.ts"

const payload = { usage: {
  rolling: { status: "ok", percent: 30, resetsAt: "2026-12-16T18:00:00.000Z" },
  weekly: { status: "ok", percent: 50, resetsAt: "2026-12-22T00:00:00.000Z" },
  monthly: { status: "ok", percent: 20, resetsAt: "2027-01-15T00:00:00.000Z" },
} }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

test("normalizeUsage keeps the three windows and rejects bad payloads", () => {
  assert.deepEqual(normalizeUsage(payload), payload.usage)
  assert.throws(() => normalizeUsage({ usage: { rolling: { status: "ok" } } }), TypeError)
  assert.throws(() => normalizeUsage(null), TypeError)
})

test("usageLimited detects rate-limited or 100 percent", () => {
  assert.equal(usageLimited(payload.usage), false)
  assert.equal(usageLimited({ ...payload.usage, weekly: { ...payload.usage.weekly, status: "rate-limited" } }), true)
  assert.equal(usageLimited({ ...payload.usage, monthly: { ...payload.usage.monthly, percent: 100 } }), true)
})

test("fetchGoUsage sends bearer/org headers and returns normalized windows", async () => {
  let seen: { url: string; init: RequestInit } | undefined
  const res = await fetchGoUsage({ token: "tok_test", orgID: "org_a", fetchImpl: (async (url: string, init: RequestInit) => { seen = { url, init }; return json(200, payload) }) as typeof fetch })
  assert.equal(seen?.url, "https://opencode.ai/inference/go/v1/usage")
  const headers = seen?.init.headers as Record<string, string>
  assert.equal(headers.authorization, "Bearer tok_test")
  assert.equal(headers["x-opencode-org-id"], "org_a")
  assert.deepEqual(res, { ok: true, windows: payload.usage })
})

test("fetchGoUsage omits org header without orgID and maps 401/403/500/network", async () => {
  let headers: Record<string, string> | undefined
  await fetchGoUsage({ token: "t", fetchImpl: (async (_u: string, init: RequestInit) => { headers = init.headers as Record<string, string>; return json(200, payload) }) as typeof fetch })
  assert.equal(headers?.["x-opencode-org-id"], undefined)
  assert.deepEqual(await fetchGoUsage({ token: "t", fetchImpl: (async () => json(401, { type: "error" })) as typeof fetch }), { ok: false, kind: "unauthorized" })
  assert.deepEqual(await fetchGoUsage({ token: "t", fetchImpl: (async () => json(403, { error: { type: "EntitlementError" } })) as typeof fetch }), { ok: false, kind: "no_subscription" })
  assert.deepEqual(await fetchGoUsage({ token: "t", fetchImpl: (async () => json(500, { secret: "tok_test" })) as typeof fetch }), { ok: false, kind: "error" })
  assert.deepEqual(await fetchGoUsage({ token: "t", fetchImpl: (async () => { throw new Error("offline") }) as typeof fetch }), { ok: false, kind: "error" })
})
```

- [ ] **Step 2: 运行确认失败**：`node --experimental-strip-types --test src/server/usage.test.ts` → 模块不存在。
- [ ] **Step 3: 实现 `src/server/usage.ts`**：按 Interfaces；`fetchGoUsage` 用 `AbortSignal.timeout(8000)`（存在时）; `normalizeUsage` 只保留 `status/percent/resetsAt` 并严格校验；不返回任何上游错误文本。
- [ ] **Step 4: 运行通过**：`node --experimental-strip-types --test src/server/usage.test.ts` → 4 tests pass；`npm test` 全绿。
- [ ] **Step 5: 提交**：`git add -A && git commit -m "feat: add OpenCode Go usage fetch and normalization"`。

---

### Task 3: 原生账号枚举与激活封装（`src/server/accounts.ts`）

**Files:**
- Create: `src/server/accounts.ts`, `src/server/accounts.test.ts`

**Interfaces:**
- Consumes: 无
- Produces:
  - `export const INTEGRATION_ID = "opencode"`
  - `export interface ConnectionLike { type?: unknown; id?: unknown; label?: unknown; method?: unknown }`
  - `export interface IntegrationLike { get?(input: { integrationID: string }): Promise<unknown>; connection?: { active?(id: string): Promise<unknown>; resolve?(connection: unknown): Promise<unknown> } }`
  - `export interface CredentialLike { activate?(input: { credentialID: string }): Promise<unknown> }`
  - `export interface ResolvedAccount { id: string; label: string; email: string; orgName: string; orgID: string; token: string; active: boolean }`（`token` 为 Server 内部字段；不得直接进 RPC 输出）
  - `export function extractConnections(integrationResponse: unknown): ConnectionLike[]`（兼容 `{data:{connections}}`、`{connections}`、数组）
  - `export function extractCredentialValue(value: unknown): { token: string; email: string; orgName: string; orgID: string } | undefined`（oauth → `access`；key/api/缺省 type → `key ?? access ?? token`；metadata 中 `email/orgName/orgID` 取字符串，缺失为 `""`；空白 token 返回 undefined）
  - `export async function listAccounts(integration: IntegrationLike): Promise<ResolvedAccount[]>`：`integration.get({integrationID:"opencode"})` 取 connections → 过滤 `type === "credential"` 且 `id` 非空字符串；`integration.connection.active("opencode")` 取 active（失败/缺失则无 active）；对每个连接 `resolve(connection)`（失败则 token 为空字符串、其余字段尽量取连接 label/id）；`label = conn.label` 非空字符串，否则 email，否则 `"OpenCode"`；`active = conn.id === activeID`；保持连接顺序。
  - `export async function activateCredential(credential: CredentialLike, credentialID: string): Promise<void>`：要求 `typeof credential.activate === "function"`，否则抛错；调用 `credential.activate({ credentialID })`。

- [ ] **Step 1: 写失败测试** `src/server/accounts.test.ts`

```ts
import test from "node:test"
import assert from "node:assert/strict"
import { extractConnections, extractCredentialValue, listAccounts, activateCredential } from "./accounts.ts"

const connA = { type: "credential", id: "cred_a", label: "大号", method: "oauth" }
const connB = { type: "credential", id: "cred_b", label: "小号", method: "oauth" }

test("extractConnections handles wrapped, bare and array shapes", () => {
  assert.deepEqual(extractConnections({ data: { connections: [connA] } }), [connA])
  assert.deepEqual(extractConnections({ connections: [connA, connB] }), [connA, connB])
  assert.deepEqual(extractConnections([connA]), [connA])
  assert.deepEqual(extractConnections(null), [])
})

test("extractCredentialValue reads oauth and key values without leaking extras", () => {
  assert.deepEqual(
    extractCredentialValue({ type: "oauth", access: "tok_a", refresh: "r", metadata: { email: "a@example.com", orgName: "大号", orgID: "org_a" } }),
    { token: "tok_a", email: "a@example.com", orgName: "大号", orgID: "org_a" },
  )
  assert.deepEqual(extractCredentialValue({ type: "key", key: " oc_sk_x " }), { token: "oc_sk_x", email: "", orgName: "", orgID: "" })
  assert.equal(extractCredentialValue({ type: "oauth", access: "  " }), undefined)
  assert.equal(extractCredentialValue(null), undefined)
})

test("listAccounts resolves credentials, marks active id and tolerates resolve failure", async () => {
  const integration = {
    async get() { return { data: { connections: [connA, connB, { type: "env", name: "OPENCODE_API_KEY" }] } } },
    connection: {
      async active() { return { type: "credential", id: "cred_b", label: "小号" } },
      async resolve(conn: unknown) {
        const id = (conn as { id: string }).id
        if (id === "cred_a") return { type: "oauth", access: "tok_a", metadata: { email: "big@example.com", orgName: "大号", orgID: "org_big" } }
        throw new Error("resolve failed")
      },
    },
  }
  const accounts = await listAccounts(integration)
  assert.equal(accounts.length, 2)
  assert.deepEqual(accounts[0], { id: "cred_a", label: "大号", email: "big@example.com", orgName: "大号", orgID: "org_big", token: "tok_a", active: false })
  assert.deepEqual(accounts[1], { id: "cred_b", label: "小号", email: "", orgName: "", orgID: "", token: "", active: true })
})

test("listAccounts works when active lookup fails and activateCredential forwards id", async () => {
  const integration = {
    async get() { return { connections: [connA] } },
    connection: {
      async active() { throw new Error("unavailable") },
      async resolve() { return { type: "key", key: "tok_key" } },
    },
  }
  const accounts = await listAccounts(integration)
  assert.equal(accounts[0].active, false)
  assert.equal(accounts[0].token, "tok_key")
  const calls: unknown[] = []
  await activateCredential({ async activate(input) { calls.push(input) } }, "cred_a")
  assert.deepEqual(calls, [{ credentialID: "cred_a" }])
  await assert.rejects(() => activateCredential({}, "cred_a"))
})
```

- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现 `src/server/accounts.ts`**：按 Interfaces；`integration.get` 抛错时返回 `[]`（service 层决定 status 表现）；`connection.active` 抛错吞掉返回无 active；resolve 抛错按 token 空处理但保留连接信息。
- [ ] **Step 4: 运行通过**：`node --experimental-strip-types --test src/server/accounts.test.ts` → 4 tests pass；`npm test` 全绿。
- [ ] **Step 5: 提交**：`git add -A && git commit -m "feat: list and activate native OpenCode credentials"`。

---

### Task 4: 服务编排（`src/server/service.ts`）

**Files:**
- Create: `src/server/service.ts`, `src/server/service.test.ts`

**Interfaces:**
- Consumes: Task 2 `fetchGoUsage`, `usageLimited`, `UsageState`, `UsageWindows`；Task 3 `listAccounts`, `activateCredential`, `IntegrationLike`, `CredentialLike`
- Produces:
  - `export type CredentialState = "ok" | "needs_login" | "unavailable"`
  - `export interface AccountState { id: string; label: string; email: string; orgName: string; active: boolean; credential: CredentialState; usage?: UsageState }`
  - `export interface SwitcherState { activeCredentialID: string; accounts: AccountState[] }`
  - `export class SwitchError extends Error { code: "not_found" | "switch_failed"; credentialID: string }`
  - `export interface ServiceDeps { integration: IntegrationLike; credential: CredentialLike; fetchImpl?: typeof fetch; now?: () => number; ttlMs?: number }`（`ttlMs` 默认 60000）
  - `export function createService(deps: ServiceDeps): Service`，`Service` 方法：
    - `status(input?: { force?: boolean }): Promise<SwitcherState>`
    - `switchAccount(credentialID: string): Promise<SwitcherState>`（不存在抛 `SwitchError("not_found")`；activate 抛错包装 `SwitchError("switch_failed")`；成功清目标缓存、emit `changed{reason:"switched"}`（若设置 emit），返回 status）
    - `refresh(input?: { credentialID?: string }): Promise<SwitcherState>`（清指定/全部缓存，emit `changed{reason:"usage"}`（若设置 emit），返回 status）
    - `handleEvent(event: unknown): Promise<boolean>`（仅处理 integrationID 为空或 `"opencode"` 的 `credential.switched`/`credential.updated`/`integration.updated`/`config.updated`：清全部缓存、emit `changed`（`switched` 或 `credentials`）、返回 true）
    - `setEmit(fn: (reason: string) => Promise<void> | void): void`
    - `dispose(): void`
  - 缓存：`Map<string, { at: number; result: UsageState }>` 按 credentialID；`status({force:true})` 忽略缓存；同一 credentialID 并发刷新合并为一个 in-flight Promise；无 token 的账号返回 `credential:"unavailable"` 且不包含 `usage` 字段；fetch ok → `{status: limited?"rate_limited":"ok", limited, windows, fetchedAt: now, stale:false}`；401 → `{status:"needs_login", limited:false, fetchedAt: now, stale:false}` 且 `credential:"needs_login"`；403 → `{status:"no_subscription", limited:false, fetchedAt: now, stale:false}` 且 `credential:"ok"`；error → 若旧缓存有 `windows` 则返回 `{...old, stale:true}`，否则 `{status:"error", limited:false, stale:false}`（不写缓存）；`activeCredentialID` = 当前 active 账号 id，否则 `""`。
  - 注意：`status`/`refresh` 不发 `changed`（避免 GUI 刷新循环）；只有 `switchAccount`、`refresh` 显式动作和 `handleEvent` 发。

- [ ] **Step 1: 写失败测试** `src/server/service.test.ts`

```ts
import test from "node:test"
import assert from "node:assert/strict"
import { createService, SwitchError } from "./service.ts"

const usageBody = (monthly = 20) => ({ usage: {
  rolling: { status: "ok", percent: 5, resetsAt: "2026-12-16T18:00:00.000Z" },
  weekly: { status: "ok", percent: 10, resetsAt: "2026-12-22T00:00:00.000Z" },
  monthly: { status: "ok", percent: monthly, resetsAt: "2027-01-15T00:00:00.000Z" },
} })
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

function setup(opts: { accounts?: unknown[]; fetchImpl?: typeof fetch; now?: () => number } = {}) {
  const calls: string[] = []
  let activeID = "cred_b"
  const integration = {
    async get() { return { data: { connections: [
      { type: "credential", id: "cred_a", label: "大号", method: "oauth" },
      { type: "credential", id: "cred_b", label: "小号", method: "oauth" },
      { type: "credential", id: "cred_c", label: "失效", method: "oauth" },
    ] } } },
    connection: {
      async active() { return activeID ? { type: "credential", id: activeID, label: activeID === "cred_a" ? "大号" : "小号" } : undefined },
      async resolve(conn: unknown) {
        const id = (conn as { id: string }).id
        if (id === "cred_c") throw new Error("resolve failed")
        return { type: "oauth", access: `tok_${id}`, metadata: { email: `${id}@example.com`, orgName: id === "cred_a" ? "大号" : "小号", orgID: `org_${id}` } }
      },
    },
  }
  const credential = { async activate(input: { credentialID: string }) { calls.push(`activate:${input.credentialID}`); activeID = input.credentialID } }
  let clock = 1000
  const emitted: Array<{ reason: string }> = []
  const fetchImpl = opts.fetchImpl ?? (async (url: string) => {
    calls.push(`fetch:${url}`)
    return json(200, usageBody())
  })
  const service = createService({ integration, credential, fetchImpl: fetchImpl as typeof fetch, now: opts.now ?? (() => clock) })
  service.setEmit((reason) => { emitted.push({ reason }) })
  return { service, calls, emitted, advance: (ms: number) => { clock += ms }, integration, credential }
}

test("status returns accounts with active id, quota, unavailable without token and no secrets", async () => {
  const { service } = setup()
  const state = await service.status()
  assert.equal(state.activeCredentialID, "cred_b")
  assert.equal(state.accounts.length, 3)
  assert.equal(state.accounts[0].token, undefined)
  assert.equal(JSON.stringify(state).includes("tok_"), false)
  assert.deepEqual(state.accounts[0], {
    id: "cred_a", label: "大号", email: "cred_a@example.com", orgName: "大号", active: false, credential: "ok",
    usage: { status: "ok", limited: false, windows: usageBody().usage, fetchedAt: 1000, stale: false },
  })
  assert.equal(state.accounts[1].active, true)
  assert.deepEqual(state.accounts[2], { id: "cred_c", label: "失效", email: "", orgName: "", active: false, credential: "unavailable" })
})

test("status caches usage for ttl and force refetches", async () => {
  let fetches = 0
  const { service, advance } = setup({ fetchImpl: (async () => { fetches++; return json(200, usageBody()) }) as typeof fetch })
  await service.status()
  await service.status()
  assert.equal(fetches, 2) // cred_a + cred_b, cred_c has no token
  advance(60001)
  await service.status()
  assert.equal(fetches, 4)
  await service.status({ force: true })
  assert.equal(fetches, 6)
})

test("rate-limited, needs_login, no_subscription and stale error mapping", async () => {
  let mode: "limited" | "401" | "403" | "500" = "limited"
  const { service } = setup({ fetchImpl: (async () => {
    if (mode === "limited") return json(200, usageBody(100))
    if (mode === "401") return json(401, { error: "unauthorized" })
    if (mode === "403") return json(403, { error: { type: "EntitlementError" } })
    return json(500, {})
  }) as typeof fetch })
  let state = await service.status()
  assert.equal(state.accounts[0].usage?.status, "rate_limited")
  assert.equal(state.accounts[0].usage?.limited, true)
  mode = "401"
  state = await service.status({ force: true })
  assert.equal(state.accounts[1].credential, "needs_login")
  assert.equal(state.accounts[1].usage?.status, "needs_login")
  assert.equal(state.accounts[1].usage?.windows, undefined)
  mode = "403"
  state = await service.status({ force: true })
  assert.equal(state.accounts[0].usage?.status, "no_subscription")
  assert.equal(state.accounts[0].credential, "ok")
  // stale fallback: first get a successful limited result, then fail
  mode = "limited"
  await service.status({ force: true })
  mode = "500"
  state = await service.status({ force: true })
  assert.equal(state.accounts[0].usage?.status, "rate_limited")
  assert.equal(state.accounts[0].usage?.stale, true)
})

test("switchAccount activates existing credential, clears target cache, emits switched", async () => {
  const { service, calls, emitted } = setup()
  await service.status()
  const state = await service.switchAccount("cred_a")
  assert.ok(calls.includes("activate:cred_a"))
  assert.equal(emitted.at(-1)?.reason, "switched")
  assert.equal(state.activeCredentialID, "cred_a")
  assert.equal(state.accounts.find((a) => a.id === "cred_a")?.active, true)
  await assert.rejects(() => service.switchAccount("missing"), (e: unknown) => e instanceof SwitchError && e.code === "not_found" && e.credentialID === "missing")
  const failing = setup()
  failing.credential.activate = async () => { throw new Error("nope") }
  await assert.rejects(() => failing.service.switchAccount("cred_a"), (e: unknown) => e instanceof SwitchError && e.code === "switch_failed")
})

test("refresh clears selected cache and emits usage; handleEvent filters and invalidates", async () => {
  let fetches = 0
  const { service, emitted } = setup({ fetchImpl: (async () => { fetches++; return json(200, usageBody()) }) as typeof fetch })
  await service.status()
  assert.equal(fetches, 2)
  await service.refresh({ credentialID: "cred_a" })
  assert.equal(fetches, 3)
  assert.equal(emitted.at(-1)?.reason, "usage")
  assert.equal(await service.handleEvent({ type: "credential.updated", data: { integrationID: "opencode" } }), true)
  assert.equal(emitted.at(-1)?.reason, "credentials")
  assert.equal(await service.handleEvent({ type: "credential.updated", data: { integrationID: "github" } }), false)
  assert.equal(await service.handleEvent({ type: "credential.switched", data: { integrationID: "opencode", credentialID: "cred_a" } }), true)
  assert.equal(emitted.at(-1)?.reason, "switched")
  assert.equal(await service.handleEvent({ type: "session.idle" }), false)
})

test("concurrent status dedupes in-flight usage fetch per credential", async () => {
  let fetches = 0
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => { release = resolve })
  const { service } = setup({ fetchImpl: (async () => { fetches++; await gate; return json(200, usageBody()) }) as typeof fetch })
  const a = service.status()
  const b = service.status()
  release?.()
  await Promise.all([a, b])
  assert.equal(fetches, 2)
})
```

- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现 `src/server/service.ts`**：
  - 内部缓存 `Map<string, { at: number; result: UsageState }>` 与 `inflight = Map<string, Promise<{ result: UsageState }>>`；`loadUsage(account, force)` 查缓存（`!force && cache && now-at < ttlMs`）→ 复用；in-flight 复用；否则调 `fetchGoUsage` 映射结果（成功写缓存；401/403 写缓存；error 不写缓存并走 stale 回退）；`try/finally` 删除 in-flight。
  - `status()`：`listAccounts(integration)`；逐账号并行 `loadUsage`（仅 token 非空）；组装 `AccountState`（不携带 token/orgID 内部字段）；`activeCredentialID` 取 active 账号 id 或 `""`；按连接顺序返回。
  - `switchAccount(credentialID)`：先 `listAccounts` 找账号；缺失抛 `SwitchError("not_found", credentialID)`；`activateCredential` catch 抛 `SwitchError("switch_failed", credentialID)`；成功 `cache.delete(credentialID)`，emit `switched`，`return status()`（注意不 force 全部，只有目标会重查；如果 activate 后假 integration active 未变，状态仍以真实 integration 为准）。
  - `refresh({credentialID}?)`：删除指定/全部缓存条目，emit `usage`，返回 `status()`。
  - `handleEvent(event)`：校验 `event.type` 与 `data.integrationID`；相关事件清空缓存、emit、返回 true；忽略返回 false；`setEmit` 替换回调；`dispose` 清空缓存/inflight 标记。
- [ ] **Step 4: 运行通过**：`node --experimental-strip-types --test src/server/service.test.ts` → 6 tests pass；`npm run typecheck`；`npm test` 全绿。
- [ ] **Step 5: 提交**：`git add -A && git commit -m "feat: add switcher service with quota cache and native account switch"`。

---

### Task 5: Server 入口、RPC 注册与事件接线（`src/index.ts`）

**Files:**
- Modify: `src/index.ts`
- Create: `src/index.test.ts`

**Interfaces:**
- Consumes: Task 4 `createService`, `SwitchError`；Task 1 `Switcher`
- Produces: `src/index.ts` 默认导出 `Plugin.define({ id: "opencode-go-switcher", async setup(ctx) })`：
  - 创建 `service = createService({ integration: ctx.integration, credential: ctx.credential })`；`const ac = new AbortController()`。
  - `const reg = await ctx.rpc.register(Switcher, { status: (input) => service.status(input as {force?:boolean}), switchAccount: async (input, call) => { const { credentialID } = input as {credentialID:string}; try { return { state: await service.switchAccount(credentialID) } } catch (e) { if (e instanceof SwitchError) return call.error(e.code, e.code === "not_found" ? "Credential not found" : "Could not activate credential", { credentialID }); throw e } }, refresh: async (input) => ({ state: await service.refresh(input as {credentialID?:string}) }) })`。
  - `service.setEmit((reason) => reg.events.emit("changed", { reason }))`（RPC event `changed` schema `{reason:string}`）。
  - 后台消费 `ctx.event.subscribe({ types: ["credential.switched","credential.updated","integration.updated","config.updated"], signal: ac.signal })`：对每个事件 `void service.handleEvent(ev).catch(() => {})`；循环捕获中止/异常避免 unhandled rejection。
  - 返回 cleanup：`ac.abort(); service.dispose()`（重复调用安全）。

- [ ] **Step 1: 写失败测试** `src/index.test.ts`

```ts
import test from "node:test"
import assert from "node:assert/strict"
import index from "./index.ts"

function fakeCtx() {
  const emitted: Array<{ name: string; data: unknown }> = []
  const handlers: Record<string, (input: unknown, call: { error: (type: string, message: string, data: unknown) => unknown }) => Promise<unknown>> = {}
  const events: unknown[] = []
  let subscribeSignal: AbortSignal | undefined
  const ctx = {
    integration: {
      async get() { return { data: { connections: [{ type: "credential", id: "cred_a", label: "大号", method: "oauth" }] } } },
      connection: {
        async active() { return { type: "credential", id: "cred_a", label: "大号" } },
        async resolve() { return { type: "oauth", access: "tok", metadata: { email: "a@example.com", orgName: "大号", orgID: "org_a" } } },
      },
    },
    credential: { async activate() {} },
    rpc: {
      async register(_contract: unknown, impl: typeof handlers) {
        Object.assign(handlers, impl)
        return {
          events: { async emit(name: string, data: unknown) { emitted.push({ name, data }) } },
          dispose: async () => {},
        }
      },
    },
    event: {
      async *subscribe(opts: { types: string[]; signal: AbortSignal }) {
        subscribeSignal = opts.signal
        for (const ev of events) yield ev
      },
    },
  }
  return { ctx, emitted, handlers, events, signal: () => subscribeSignal }
}

test("setup registers RPC methods, emits changed on switch, and cleans up subscription", async () => {
  const f = fakeCtx()
  const cleanup = await index.setup(f.ctx as never)
  assert.equal(typeof cleanup, "function")
  assert.ok(f.handlers.status && f.handlers.switchAccount && f.handlers.refresh)
  const call = { error: (type: string, message: string, data: unknown) => ({ type, message, data }) }
  const state = await f.handlers.status({}, call) as { accounts: unknown[] }
  assert.equal(state.accounts.length, 1)
  assert.equal(JSON.stringify(state).includes("tok"), false)
  const switched = await f.handlers.switchAccount({ credentialID: "cred_a" }, call)
  assert.ok("state" in (switched as object))
  assert.equal(f.emitted.at(-1)?.name, "changed")
  assert.deepEqual(f.emitted.at(-1)?.data, { reason: "switched" })
  const missing = await f.handlers.switchAccount({ credentialID: "cred_x" }, call) as { type: string }
  assert.equal(missing.type, "not_found")
  assert.equal(typeof f.signal()?.aborted, "boolean")
  await cleanup()
  assert.equal(f.signal()?.aborted, true)
  await cleanup()
})

test("setup disposes service when event cleanup runs (no unhandled rejection)", async () => {
  const f = fakeCtx()
  const cleanup = await index.setup(f.ctx as never)
  await assert.doesNotReject(async () => { await cleanup() })
})
```

> 注：`@opencode/plugin` 的 `Plugin.define` 返回对象可能没暴露 `.setup`；若返回的是定义对象，测试通过调用 `index.setup` 或读取定义属性完成（实现时以实际类型为准并 ledger 记录）。更稳妥：把接线逻辑抽成 `export async function setupPlugin(ctx)` 并由 `setup: setupPlugin` 引用，测试直接调用 `setupPlugin`。

- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现 `src/index.ts`**（按 Interfaces；建议 `export async function setupPlugin(ctx)` 供测试，`Plugin.define({ id, setup: setupPlugin })`）；RPC error 参数与 `Switcher` 错误 schema 匹配；确保事件循环在 abort 后安静退出且 `.catch(() => {})` 覆盖。
- [ ] **Step 4: 运行通过**：`node --experimental-strip-types --test src/index.test.ts` → 2 tests pass；`npm run typecheck`；`npm test` 全绿。
- [ ] **Step 5: 提交**：`git add -A && git commit -m "feat: wire switcher server RPC and OpenCode events"`。

---

### Task 6: GUI 格式化/文案 + 胶囊、设置页与命令

**Files:**
- Create: `src/gui/format.ts`, `src/gui/format.test.ts`, `src/gui/i18n.ts`, `src/gui/i18n.test.ts`, `src/gui/pills.tsx`（或留在 `src/gui.tsx`，按实际类型拆分）, `src/gui/settings.tsx`
- Modify: `src/gui.tsx`

**Interfaces:**
- Consumes: Task 1 `Switcher`、图标；Task 5 RPC 方法/事件/状态形状
- Produces:
  - `src/gui/format.ts`:
    - `export function formatResetShort(iso: string, now?: Date): string`（无效日期返回原字符串；与 `now` 同一本地日 `HH:mm`，否则 `M/D HH:mm`；小时分钟两位补零）
    - `export function formatResetFull(iso: string, locale?: string): string`（`toLocaleString`）
    - `export function rangePercent(value: number): number`（clamp 0–100）
    - `export function windowTone(window: {status:string;percent:number}): "success"|"warning"|"danger"`（`rate-limited` 或 percent>=100 → danger；percent>=80 → warning；否则 success）
  - `src/gui/i18n.ts`：导出 `I18N = { en: {...}, zh: {...} }`，键集合完全一致，至少包含：`title`, `settingsDescription`, `settingsSection`, `accountMenuRefresh`, `accountMenuSettings`, `switchCommand`, `refreshCommand`, `loading`, `notSignedIn`, `unavailable`, `current`, `switch`, `switching`, `refresh`, `refreshing`, `refreshAll`, `updatedAt`, `statusOk`, `rateLimited`, `needsLogin`, `noSubscription`, `staleNote`, `quota5h`, `quotaWeekly`, `quotaMonthly`, `quota5hShort`, `quotaWeeklyShort`, `quotaMonthlyShort`, `resets`, `switchSuccess`, `refreshSuccess`, `switchFailed`, `refreshFailed`, `bindHint`, `noAccounts`, `openSettings`；`GO = "Go"` 样式统一。
  - `src/gui.tsx`：
    - `Plugin.define({ icons: { switcher }, i18n: I18N, setup(ctx) { ... } })`；`const t = (key, params) => ctx.t(key, params)`；`const rpc = () => ctx.client.rpc(Switcher)`。
    - Solid signals：`state` (`SwitcherState | null`), `loading` (true), `error` (boolean), `busy` (string); `loadStatus(force=false)`：调 `rpc().status({ force })` 更新 `state`/清 error；失败保留 state 并置 error（首次失败时 `state` 为 null → 胶囊显示 `Go · 暂不可用`）。`switchTo(credentialID)`：`busy=credentialID`，调 `rpc().switchAccount({ credentialID })` → `setState(res.state)`，`ctx.toast.show({ variant: "success", title: ctx.t("switchSuccess", { label }) })`；catch → error toast `switchFailed`；finally busy="". `refreshAccount(credentialID?)`：调 `rpc().refresh(credentialID ? {credentialID} : {})` → `setState(res.state)`；可静默失败 toast `refreshFailed`。
    - 生命周期：setup 时 `loadStatus()`；`setInterval` 60s 轮询（`document.visibilityState === "visible"` 时才轮询）；`visibilitychange` 可见时刷新；订阅 `rpc().events?.on?.("changed", () => void loadStatus(), { signal: ctx.signal })`（用 try/catch 与可选链）；全部用 `onCleanup` 清理。所有调用处读取 `ctx.client`，不缓存客户端。
    - 注册 `ComposerPill`（多个独立胶囊，id：`account` order 100、`rolling` 101、`weekly` 102、`monthly` 103、`status` 104；每个 `show(input)` 返回 view 或 `undefined`；所有文案通过 `ctx.t`、时间用 format helpers；在 `show` 内读取 `ctx.locale.locale()` 触发语言变化重算）：
      - `account`：始终显示（`loading && !state` → `Go · 加载中…`；`!state && error` → `Go · 暂不可用`；无激活账号 → `Go · 未登录`；否则 `Go · ${label}`），icon `ctx.icons.switcher`，tone：active usage limited → `warning`，needs_login/no_subscription/error → `danger`；`title` 包含 label/email；`rows`：每个账号一行（当前行 label `${label} · ${t("current")}` 无 run；非当前行 run=switchTo(id)），带 detail 为 `5h X% · 周 Y% · 月 Z%`（无 windows 时状态文案），tone 当前 success / 限流 warning / 需登录 danger；末尾加 `accountMenuRefresh`（run=refreshAccount()）与 `accountMenuSettings`（run=`ctx.layout.settings(ctx.id)`）；无账号时 rows 只有 `accountMenuSettings`。
      - `rolling` / `weekly`：仅当激活账号 `usage.windows` 存在时显示：`${short} ${percent}% · ${resets} ${formatResetShort(resetsAt, new Date())}`，title 完整本地重置时间 + 状态；tone 按 windowTone（映射到 ComposerPillTone：success→undefined 或 success，warning→warning，danger→danger）。
      - `monthly`：仅当 windows 存在时显示 `${short} ${percent}%`；title 含状态/完整重置时间；tone 同 windowTone。
      - `status`：仅当 `state` 存在、有激活账号且该账号无 `usage.windows` 时显示状态文案（needs_login→需重新登录，no_subscription→无 Go 订阅，error→暂不可用，stale 有 windows 时不用此 pill）；tone danger/warning；无激活账号或加载中返回 undefined。
      - 若多 `ComposerPill` 注册在运行时不生效/宿主限制，降级：注册单个 `Slot` `at: "session.header"` 渲染同款四个胶囊（CSS 内联 token），并 ledger 记录。
    - 注册 `SettingsPage`（id `"opencode-go-switcher"`, `get title() { return t("title") }`, icon `ctx.icons.switcher`, getter entries `[{id:"accounts", title:t("settingsSection")}]`, render: 使用 `ctx.ui.SettingsLayout`/`ctx.ui.SettingsSection`（如 `ui.SettingsRow` 不合适则用卡片 DOM + 宿主主题变量/`ui.Button`））：列出账号卡片（label、current 徽标、email、orgName、三档进度条/百分比/状态徽标/完整本地重置时间、staleNote、切换/刷新按钮、busy/disabled），底部 `updatedAt` + `refreshAll` 按钮、`bindHint` 提示；无账号显示 `noAccounts` + `bindHint`；window 窄时纵向堆叠自适应。
    - 注册 `Command`（`ctx.add(Command, () => ...)` 响应式）：对每个账号生成 `{ id: "switch-" + sanitize(id), title: ctx.t("switchCommand", { label }), group: ctx.t("title"), run: () => void switchTo(id) }`（enabled 条件：非当前且非 busy）；另一个 `{ id: "refresh", title: ctx.t("refreshCommand"), run: () => void refreshAccount() }`。
  - 测试（`format.test.ts` / `i18n.test.ts`）：格式化固定 `now`（同天/跨天/补零/无效日期/年度跨年）；`i18n` en/zh 键一致与所有必需键存在；可加静态测试检查 `src/gui.tsx` 注册了 `ComposerPill`/`SettingsPage`/`Command`、使用 `ctx.t` 与 `ctx.icons.switcher`、未在 GUI 引入 token 字段（源码不含 `access`/`refresh` 读取）。
- [ ] **Step 1: 写失败测试**（format/i18n 测试先写，确认缺少模块失败）。
- [ ] **Step 2: 运行确认失败**：`node --experimental-strip-types --test src/gui/format.test.ts src/gui/i18n.test.ts`。
- [ ] **Step 3: 实现 GUI 文件**：先查看 `node_modules/@opencode/plugin/gui` 类型确认 `ComposerPill`/`SettingsPage`/`Command`/`ctx.ui`/`ctx.layout`/`ctx.toast`/`ctx.locale`/`ctx.icons`/RPC 事件签名；按实际类型实现（必要时 ledger ruling 调整组件细节）。注意 Solid 顶层 hooks 必须在 `setup`/组件内；`show`/`render` 中响应式读取 signals；不要使用宿主不提供的模块（仅 `solid-js`/`@opencode/plugin/gui`/`./rpc.ts`）。
- [ ] **Step 4: 验证**：`npm test` 全绿；`npm run typecheck` 通过；`npm run build` 产出 `dist/gui-experimental.cjs`；检查产物不为空。
- [ ] **Step 5: 提交**：`git add -A && git commit -m "feat: add composer pills, settings page and commands"`。

---

### Task 7: 本地安装到 OpenCode、端到端验收、UX 审查与收尾

**Files:**
- Modify: 按验收缺陷修复 `src/**`、测试、`README.md`
- Create: `docs/VERIFICATION.md`

- [ ] **Step 1: 全量自动验证**：`npm test`、`npm run typecheck`、`npm run build` 全绿；`git status` 干净。
- [ ] **Step 2: 安装到本机 OpenCode**：备份 `~/.config/opencode/opencode.jsonc`；在 `plugins` 中加入 `~/dev/opencode-go-switcher`（保留所有其他插件/设置）；确认 OpenCode 配置热加载后服务端插件加载（查看 `~/.local/share/opencode/log/opencode.log` 或 `opencode plugin list` / 调用 RPC），必要时确认 GUI 是否自动加载（不重启共享服务，避免影响当前会话；如确需重启 OpenCode Desktop 才显示 GUI，先与用户确认）。
- [ ] **Step 3: Server/RPC 端到端（真实切换并恢复现场）**：
  - 用 RPC 调 `status`：确认返回 `大号`（月 100% `rate_limited`）、`小号`（ok），`activeCredentialID` 为当前激活（开始为 `小号`），无 token 泄露。
  - 调 `switchAccount` 切到 `大号`：验证 `opencode auth export` 中 `大号.active === true`、`小号.active === false`，以及 `opencode auth list` 反映切换；再调 `switchAccount` 切回 `小号` 并验证 active 恢复为 `小号`（与初始状态一致）。
  - 调 `refresh` / `status({force:true})` 验证额度刷新与缓存；验证 RPC 事件 `changed` 在切换时推送。
  - 若直接调用 RPC 需要客户端：可用 OpenCode 自带的 RPC HTTP 端点或临时 Node 脚本（放临时目录，不提交），或通过 CLI/API；记录实际使用方式。若无法从外部调用，则临时在本地插件加一次性验证脚本/命令并移除以验证插件实际注册的 RPC 行为（记录并提交缺陷修复）。
- [ ] **Step 4: 界面验收**：请用户在 OpenCode Desktop 确认输入框上方胶囊（`Go · 小号` + `5h 9% · 重置 …` + `周 9% · 重置 …` + `月 4%`）、点账号胶囊可切换大号/小号及 toast、设置页卡片/进度条/切换/刷新、命令面板命令；确认浅色/深色与窄窗口；记录用户反馈并修复问题。
- [ ] **Step 5: UX/代码审查与收尾**：派 fresh subagent 做一次代码级 UX 审查（发现可读性/状态/响应式/可访问性问题并按需修复并回归测试）；再派 fresh reviewer 做整分支最终 code review，修复 Critical/Important，记录 Minor/Ruling；写 `docs/VERIFICATION.md`（命令结果、真实切换记录、界面验收结果、未验证项）；补齐 `README.md`（安装、使用、限制、开发命令）。提交并完成分支收尾。
