# Verification record — opencode-go-switcher

## Update — OpenCode Desktop 2.6.3 (Rune / Psychoscript) migration

Date: 2026-12-18
OpenCode: 2.6.3 (desktop app + shared background server; plugin contract 1.20)

OpenCode 2.6 dropped the Electron/Solid `.cjs` GUI bundles. The server half and RPC contract were kept as-is; the GUI was rewritten as a Psychoscript window plugin under `gui/`.

### Changes

- `gui/plugin.toml`: Psychoscript manifest (`id = "opencode-go-switcher"`, `version = "0.2.0"`, `contract = "1.20"`, `capabilities = ["server-write"]`).
- `gui/init.js`: CommonJS window half using `@opencode/plugin` (`defineWindow`) and `@opencode/ui`; composer pills (`AddComposerPill`), Settings page with a `Refresh all` header action (`AddSettingsPage` + `renderActions`), command palette entries (`AddCommand`), RPC via `Server.RpcAsync`, keeping the request/mutation ordering guards. The current account's card shows a `Current` badge without a redundant switch button.
- `gui/format.js`, `gui/locales/{en,zh}.json`, `gui/icons/*.svg`: ported from `src/gui/` (icons are standalone `currentColor` SVG files).
- `package.json`: `exports["./gui-experimental"]` now points to `./gui/plugin.toml`; removed Vite/Solid/build scripts; `@opencode/plugin` 2.6.3 devDependency; `npm test` runs `node --test` tests under `tests/` plus the existing `src/**/*.test.ts` (with `--experimental-strip-types`).
- Removed `src/gui.tsx`, `src/gui/`, `vite.config.ts`, `tsconfig.gui.json`, `dist/gui-experimental.cjs`.

### Automated checks

- `npm test`: 35 tests passed (server/RPC suites unchanged; format helpers, locale parity and manifest/static GUI checks added).
- `npm run typecheck`: passed.
- Host resolution: `resolveModule("opencode-go-switcher/gui-experimental", <repo>)` resolves to `gui/plugin.toml`.

### Headless app renders (real OpenCode 2.6.3 app binary, fixture scene)

- `OpenCode --plugin-index --plugin-dir <dir>` lists `opencode-go-switcher 0.2.0 (contract 1.20, Dev, On)` and the `refresh` command.
- `--plugin-dir <gui> --scene session --snap ...` renders the composer pills with fixture RPC state (`Go · Main`, `5h 11% · resets ...`, `Wk 84% ...`, `Mo 100%` with warning/danger tones) — see `docs/screenshots/composer-pills.png`.
- Settings page (`Layout.OpenSettings("opencode-go-switcher")`) renders account cards, meters, the `Refresh all` action and the footer — see `docs/screenshots/settings.png`.
- Both screenshots used a temporary copy of `gui/` with a stub `callRpc` returning fixture accounts; no real credentials appear in them.

### Live service

- Server half still loads and answers: `POST /api/rpc/opencode-go-switcher/status` returns the live account state with HTTP 200.
- The running shared service keeps the old package exports (Node caches `package.json` per process), so its log still shows the old `dist/gui-experimental.cjs` warning until OpenCode Desktop / `opencode service restart` reloads the plugin. After restart the app asks once to trust the new manifest (`server-write`).
- Pending user verification after restart: real-account pills, account menu interaction, switch/refresh toasts, command palette entries.

---

## Original record — OpenCode 2.5.1

Date: 2026-12-16
OpenCode: 2.5.1 (V2, desktop app + shared background server)

## Automated tests & build

- `npm test` (node --experimental-strip-types --test): 30 tests passed
  - manifest, RPC contract import
  - server usage normalization/classification/headers
  - server native account extraction & activation wrapper
  - server service cache/ttl/force/rate-limit/needs_login/no_subscription/stale/in-flight dedupe/switch/refresh/event handling
  - server plugin RPC registration/event wiring/cleanup
  - GUI format helpers (same-day/cross-day reset time, clamp, tone), i18n en/zh key parity, static GUI registration & no-token-read checks
- `npm run typecheck`: passed (`tsc -p tsconfig.json && tsc -p tsconfig.gui.json`)
- `npm run build`: produced `dist/gui-experimental.cjs` (~20.1 kB), `@opencode/plugin` pinned to `2.5.1`

## Local install in OpenCode

- Backed up `~/.config/opencode/opencode.jsonc` before editing.
- Added `~/dev/opencode-go-switcher` to `plugins` in `~/.config/opencode/opencode.jsonc` (live config reload; no restart of shared service needed).
- `opencode plugin list` shows `opencode-go-switcher local ~/dev/opencode-go-switcher`.
- Server log shows plugin entry `file://~/dev/opencode-go-switcher/src/index.ts` loading.
- `GET /api/plugin/gui?id=opencode-go-switcher` returns the built GUI bundle served by the server.

## Live RPC verification (real accounts, restored state)

- `POST /api/rpc/opencode-go-switcher/status {"input":{}}`:
  - returned both stored accounts with active flags, no token fields:
    - 小号 (active): ok, 5h 11% / weekly 10% / monthly 5%
    - 大号: rate_limited (monthly 100%, rate-limited), 5h 0% / weekly 21%
- `switchAccount` to 大号: response state active=大号; `GET /api/credential` confirmed 大号 active=true, 小号 active=false.
- `refresh` 小号: returned state successfully.
- `switchAccount` back to 小号: `GET /api/credential` confirmed 小号 active=true, 大号 active=false (original state restored).

## UX review and fixes (subagent review, code-level)

A fresh-context UI/UX review was run against the plugin GUI and server code. Findings triaged and fixed:

- **Critical — GUI request ordering**: monotonic request/mutation sequence guards; polls started before a switch/refresh (or during a busy mutation) are dropped; mutation results always win.
- **Critical — integration lookup failures**: `listAccounts` now propagates `integration.get` failures instead of returning an empty list, so RPC errors surface as unavailable/stale instead of "Not signed in".
- **Important — stale/unavailable after first load**: `failed()` is kept separate from `state`; pills show an `Unavailable · May be stale` status pill and Settings shows an unavailable footer note while keeping last data; recovers on next successful load.
- **Important — event stream after server restart**: `events.on("changed")` is bound through current `ctx.client`, unbound on load failure and re-bound after recovery; 60s polling + focus/visibility refresh remain fallbacks.
- **Important — refresh race**: `refresh` forces a fresh fetch for the target (or all) accounts and uses per-credential request generations so an older in-flight poll can never overwrite refreshed cache; dispose aborts lifecycle requests.
- **Important — refresh toast correctness**: refresh result state is inspected; stale/error results show `刷新失败，显示的是缓存数据` / `refreshStale` or `refreshFailed` instead of false success; needs-login results do not claim success.
- **Important — Settings row focus**: switched `<For>` to `<Index>` so 60s state refreshes update rows in place without tearing down focus/hover.
- **Minor fixes**: tone alignment (rate-limited = warning, needs-login/error = danger), stale marker on quota pill titles + stale status pill, accounts listed in Settings search `entries`, stable command ids derived from credentialID (`switch-<sanitized id>`), `not_found` switch error surfaced with `switchNotFound`, meter `role="progressbar"` with aria values, `.ogsw-meta` block display + omitted when empty, invalid reset short renders `—`, `toLocaleString` locale fallback, status variants `rate_limited`/`limited` recognized, non-OK response bodies cancelled, fetch aborted on plugin dispose, `config.updated` removed from handled events (OpenCode fires it per-location with empty data), `connection.status === needs_auth` honored, default label `Account`, fallback colors use `currentColor`, refresh-all label shows `refreshing`.
- **Deferred/limitation**: `ctx.signal` subscription still bound per setup and rebound after failures (no explicit client-generation watcher beyond failure/recovery + polling); error toast wording is generic for switch failures other than `not_found`; >8 accounts beyond palette command cap remain switchable via pill menu/settings.

## Re-verification after review fixes

- `npm test`: 29 tests passed; `npm run typecheck`: passed; `npm run build`: produced ~20.1 kB `dist/gui-experimental.cjs`.
- Touched `~/.config/opencode/opencode.jsonc` to trigger live reload; OpenCode log shows `loading plugin` for `.../opencode-go-switcher/src/index.ts`; live RPC `status` after reload returned: 小号 active ok (5h 12%), 大号 rate_limited.

## Final whole-branch review (fresh subagent)

- No Critical issues. One Important issue fixed: `switchAccount` previously awaited post-activation account listing/quota fetch before emitting `switched`, so a transient listing failure after activation could report `switch_failed`/`rpc.internal` even though the account switched, and happy-path switches were blocked on quota network calls. Fix: emit `switched` immediately after `activateCredential`, return a fast cached/fallback state (no blocking fetch), and let the GUI refresh status in the background; test `switchAccount emits switched right after activation even if post-switch listing fails` failed first then passed.
- Re-graded Minor→Important and fixed: README token-handling wording made accurate (token read in server memory only for usage request, never persisted/RPC/GUI/logged); `@opencode/plugin` devDependency pinned to `2.5.1` per plan constraint.
- Deferred minors (recorded in ledger): `no_subscription` tone is warning rather than plan wording danger; refresh row shown with zero accounts; `refresh` emits `changed` before forced fetch finishes; `loading` edge after mutation-before-first-status; GUI arbitration/classification logic lacks behavioral unit tests (static smoke only); sanitized credentialID command-id collision edge; `connection.active()` failure shows no active account rather than unknown.
- Live re-verification after final fix: `switchAccount` 小号→大号→小号 returned 200 with `activeCredentialID` updated each time; `GET /api/credential` showed active flags flip and return to original state (小号 active).

## UX / visual verification

- Visual verification in the OpenCode Desktop window (composer pills row, dropdown menu, Settings page, toast, light/dark, narrow width) requires the user to confirm; no browser/desktop UI control was available to the implementation session.
- Pending: user visual check of the composer pills (account + 5h + weekly + monthly + status only when needed), account-menu switching, Settings page, command palette entries.
