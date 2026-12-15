# opencode-go-switcher

OpenCode Desktop（V2）插件：在已保存的 OpenCode Go 账号之间手动全局切换，并在输入框上方显示当前账号与 5 小时 / 每周 / 每月额度。

作用与 DSH 版 `dsh-opencode-go-switcher` 相同，但直接复用 OpenCode 原生凭据（`opencode` 集成下的已存账号）与 `ctx.credential.activate()`，不维护第二套 token，也不改写 OpenCode 的凭据库。

## 功能

- 输入框上方胶囊行：
  - 账号胶囊 `Go · 小号`：点击展开菜单，显示所有已存账号（当前账号 + 各账号额度摘要），可一键切换、刷新额度、打开设置页。
  - `5h 9% · 重置 18:37`、`周 9% · 重置 12/22 08:00`、`月 4%`：三档额度胶囊；5h 与每周带重置时间（当天显示 `HH:mm`，跨天 `M/D HH:mm`；悬停显示完整本地日期时间），月胶囊只显示百分比。
  - 达到 100% / 限流的胶囊用警示色和警告图标；无额度窗口时显示状态胶囊（需重新登录 / 无 Go 订阅 / 暂不可用 / 数据可能已过期）。
- 设置页「OpenCode Go 账号」：每个账号卡片展示标签、邮箱、workspace、三档进度条/百分比/状态/完整重置时间，以及切换、刷新按钮。
- 命令面板：`切换 OpenCode Go 账号：<账号>`（每个已存账号一个）、`刷新 OpenCode Go 额度`。
- 切换成功/失败、刷新结果用 OpenCode 原生 toast 反馈；切换后所有会话后续请求立即使用新激活账号，无需重启。

## 安装（本地目录）

将插件目录加入 `~/.config/opencode/opencode.jsonc` 的 `plugins`：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "~/dev/opencode-go-switcher"
  ]
}
```

OpenCode 会实时加载配置；如果桌面端未立即出现胶囊，请重新加载窗口/重启 OpenCode Desktop。插件加载后可用 `opencode plugin list` 确认出现 `opencode-go-switcher`。

## 账号管理

- 插件列出 `OpenCode` 集成（integrationID `opencode`）下已保存的凭据账号（当前本机为 `大号`、`小号`）。
- 新增账号或重新登录**复用 OpenCode 自带账号管理**，例如在终端执行 `opencode auth login`（或在 OpenCode 账号界面操作）。
- 插件不保存、不记录 token：仅在服务端进程内读取 access token 用于请求额度接口，不通过 RPC、GUI 或日志暴露；不删除或修改凭据，只调用 OpenCode 的激活接口（RPC 只返回标签、邮箱、workspace 与额度数字）。

## 限制

- 仅支持手动全局切换，不做 429 自动切换/自动重试。
- 仅提供 Desktop GUI + Server（不含 TUI 界面）。
- 依赖 OpenCode V2 的实验性 GUI 插件 API；在 OpenCode 2.5.1 上开发与验证，升级 OpenCode 后如 API 变化需同步适配。
- 额度状态来自 `https://opencode.ai/inference/go/v1/usage`；已订阅 Go 的账号显示三档百分比，未订阅的账号显示「无 Go 订阅」，需要登录或网络错误也会分别标注。
- OpenCode 负责 token 生命周期；若某账号 access 过期，额度查询可能显示「需重新登录」，在 OpenCode 账号管理重新登录即可。

## 开发

```bash
npm install
npm test            # node --experimental-strip-types --test
npm run typecheck   # tsc -p tsconfig.json && tsc -p tsconfig.gui.json
npm run build       # vite build -> dist/gui-experimental.cjs
```

本地目录改动后重新 `npm run build` 即可在已加载窗口热重载 GUI（服务端入口改动按 OpenCode 插件热重载规则生效）。
