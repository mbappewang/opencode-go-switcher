# Verification record — opencode-go-switcher

Date: 2026-12-16
OpenCode: 2.5.1 (V2, desktop app + shared background server)

## Automated tests & build

- `npm test` (node --experimental-strip-types --test): 26 tests passed
  - manifest, RPC contract import
  - server usage normalization/classification/headers
  - server native account extraction & activation wrapper
  - server service cache/ttl/force/rate-limit/needs_login/no_subscription/stale/in-flight dedupe/switch/refresh/event handling
  - server plugin RPC registration/event wiring/cleanup
  - GUI format helpers (same-day/cross-day reset time, clamp, tone), i18n en/zh key parity, static GUI registration & no-token-read checks
- `npm run typecheck`: passed (`tsc -p tsconfig.json && tsc -p tsconfig.gui.json`)
- `npm run build`: produced `dist/gui-experimental.cjs` (~17.9 kB)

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

## UX / visual verification

- UX review: pending (subagent running).
- Visual verification in the OpenCode Desktop window (composer pills row, dropdown menu, Settings page, toast, light/dark, narrow width) requires the user to confirm; no browser/desktop UI control was available to the implementation session.
- Pending: user visual check of the five composer pills (account + 5h + weekly + monthly + status only when needed), account-menu switching, Settings page, command palette entries.
