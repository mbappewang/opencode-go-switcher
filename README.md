# opencode-go-switcher

An OpenCode Desktop (V2) plugin that lets you switch between multiple saved **OpenCode Go** accounts from the composer and keep an eye on their 5-hour, weekly, and monthly quota.

It works with OpenCode's own credential store: accounts are added and signed in through OpenCode, and the plugin switches the active account through OpenCode's native credential activation API. No second token store, no copied credentials, no restart.

```
Go · Main    5h 11% · resets 18:37    Wk 10% · resets 12/22 08:00    Mo 5%
```

> Tested with OpenCode 2.5.1 on macOS. The Desktop GUI plugin API is experimental; newer OpenCode releases may require updates.

## Features

- **Quota pills above the composer**
  - `Go · <account>`: the active account; click to open the account menu.
  - `5h 11% · resets 18:37`: 5-hour rolling window with its reset time.
  - `Wk 10% · resets 12/22 08:00`: weekly window with its reset time.
  - `Mo 5%`: monthly window (percent only; full reset time is in the tooltip and Settings).
  - Reset time format: `HH:mm` when the reset is later today (local time), otherwise `M/D HH:mm`. Hover a pill for the full local date and time.
  - Windows at 100% / rate-limited show a warning icon and tone.
  - When quota cannot be shown, a status pill appears instead: `Sign-in needed`, `No Go subscription`, `Unavailable`, or `May be stale`.
- **Account menu** — click the account pill to see every saved account with a quota summary. Pick another account to switch globally, refresh quota, or open the Settings page.
- **Settings page** — **OpenCode Go accounts** shows one card per saved account with its label, email, workspace, status badge, three quota meters (percent, status, full local reset time), and **Switch** / **Refresh** buttons. A footer shows the last update time and a **Refresh all** button.
- **Command palette** — one `Switch OpenCode Go account: <label>` command per saved account, plus `Refresh OpenCode Go quota`.
- **Feedback** — native toasts report switch/refresh results; a failed refresh with cached data says so instead of claiming success.
- **Bilingual UI** — English and Chinese copy (other OpenCode locales fall back to English).

## Requirements

- OpenCode Desktop **2.5.1** (V2 plugin API).
- At least one account saved under OpenCode's `opencode` integration (two or more for switching between them). Accounts need an active OpenCode Go subscription for quota to be displayed.
- Node.js 20+ only if you build the plugin yourself (the prebuilt GUI bundle is committed in `dist/`).

## Installation

### Option 1 — install from GitHub with the OpenCode CLI

```bash
opencode plugin add github:mbappewang/opencode-go-switcher
```

OpenCode watches its configuration and reloads plugins live. If the pills do not appear right away, reload the window or restart OpenCode Desktop.

### Option 2 — clone locally and point OpenCode at the directory

```bash
mkdir -p ~/.config/opencode/local-plugins
git clone https://github.com/mbappewang/opencode-go-switcher.git \
  ~/.config/opencode/local-plugins/opencode-go-switcher
```

Add the absolute path to `plugins` in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/Users/<you>/.config/opencode/local-plugins/opencode-go-switcher"
  ]
}
```

Confirm it is loaded:

```bash
opencode plugin list
# should include:
# opencode-go-switcher   local   /Users/<you>/.config/opencode/local-plugins/opencode-go-switcher
```

The prebuilt `dist/gui-experimental.cjs` is committed, so no build step is needed. If you edit the source, run `npm install && npm run build`.

## Set up your accounts

The plugin does not implement its own login flow. Use OpenCode's native account management:

1. Sign in to each OpenCode account you want to switch between, e.g. `opencode auth login` (or the account section in OpenCode's settings). Each account is stored as a credential on the `opencode` integration.
2. Give the credentials recognizable labels (for example `Main` and `Alt`) in OpenCode — the plugin displays the credential's label.
3. Check what OpenCode has saved:

```bash
opencode auth list
opencode auth list --format json
```

The plugin lists every credential connection on the `opencode` integration. Environment-variable connections are ignored.

## Usage

### Switch accounts from the composer

Click the account pill (`Go · <label>`) above the composer. The menu lists every saved account:

- the active account is marked **Current**; selecting it does nothing,
- selecting another account activates it globally — every session's next model request uses the new account,
- **Refresh quota** re-reads usage for all accounts,
- **Account settings** opens the plugin's Settings page.

### Settings page

Open **Settings → OpenCode Go accounts** (or use the pill menu). Each account shows:

| Element | Meaning |
| --- | --- |
| Label + **Current** badge | The credential label from OpenCode and whether it is the active account |
| Email / workspace | Account email and workspace name from the credential metadata |
| Status badge | `OK`, `Rate limited`, `Sign-in needed`, `No Go subscription`, `Unavailable` |
| 5h / weekly / monthly meters | Percent used, warning color at 80%+, danger at 100% / rate-limited, full local reset time |
| **Switch to this account** | Activates that credential (disabled for the current account and while busy) |
| **Refresh** | Re-fetches that account's quota |
| **Refresh all** | Re-fetches all accounts' quota |
| **Updated** | Time of the most recent successful quota response |

A note at the bottom reminds you that adding accounts or signing in again is done through OpenCode's own account management.

### Command palette

- `Switch OpenCode Go account: <label>` — switches to that account (enabled when it is not already current).
- `Refresh OpenCode Go quota` — refreshes all accounts.

### Quota status reference

| Status | Meaning | What to do |
| --- | --- | --- |
| `OK` | All three windows are below their limits | Nothing |
| `Rate limited` | At least one window is `rate-limited` or at 100% | Wait for the reset time, switch to another account, or enable Extra Usage in the OpenCode Console |
| `Sign-in needed` | The usage request returned 401 (credential expired/invalid) | Sign in again through OpenCode account management, or switch to this account so OpenCode can refresh it |
| `No Go subscription` | The usage request returned 403 | This account/workspace has no OpenCode Go subscription |
| `Unavailable` | Network, plugin, or upstream error and no cached data exists | Retry refresh; check the plugin is loaded |
| `May be stale` | A refresh failed but a previous result is being shown | Retry when online |

The plugin reads the official OpenCode usage endpoint (`https://opencode.ai/inference/go/v1/usage`) for each saved credential.

## How it works

One package with a Server part, a GUI part, and an RPC contract:

- **Server** (`src/index.ts`, `src/server/`):
  - lists credential connections from OpenCode's `opencode` integration (`ctx.integration.get` / `connection.active` / `connection.resolve`),
  - reads each credential's access token in server memory only and queries the Go usage endpoint (8 s timeout), normalizing the `rolling` / `weekly` / `monthly` windows and caching results for 60 s per credential,
  - switches accounts by calling `ctx.credential.activate({ credentialID })`, serialized against concurrent switches,
  - subscribes to `credential.switched`, `credential.updated`, and `integration.updated` events to invalidate caches and notify the UI,
  - never returns tokens or credential metadata outside the fields in the RPC schema.
- **RPC** (`src/rpc.ts`): `status`, `switchAccount`, `refresh`, and a `changed` event.
- **GUI** (`src/gui.tsx`, built to `dist/gui-experimental.cjs`): Solid components registered through `@opencode/plugin/gui`:
  - `ComposerPill` contributions for the account pill, 5h/weekly/monthly quota pills, and the status pill,
  - a `SettingsPage` with quota meters,
  - reactive `Command` entries,
  - a small injected stylesheet using OpenCode's `--v2-*` theme tokens.

Switching only changes which saved credential is active. Adding, removing, or re-authenticating accounts is left to OpenCode itself.

## Privacy and security

- The plugin never writes, deletes, or modifies OpenCode credentials; it only calls the native activation API.
- Access tokens are read in the Server process only to query the Go usage endpoint. Tokens are never persisted by the plugin, never returned over RPC, never sent to the GUI, and never written to logs.
- The RPC/GUI state contains only credential IDs, labels, email/workspace names, quota numbers, reset times, and status codes.
- The only network request the plugin makes is `GET https://opencode.ai/inference/go/v1/usage`.
- No telemetry, no analytics, no external assets.

## Limitations

- **Manual switching only** — no automatic failover on 429 or quota exhaustion.
- **Desktop GUI + Server only** — no terminal UI (TUI) part in this version.
- **Experimental GUI API** — built and tested against OpenCode 2.5.1 and `@opencode/plugin` 2.5.1. A future OpenCode release that changes the GUI plugin API or theme tokens may need an update.
- **Account management is OpenCode's job** — the plugin cannot add or re-authenticate accounts; use OpenCode's own flow (`opencode auth login` etc.).
- **More than 8 accounts** — the command palette registers up to 8 per-account switch commands; additional accounts remain switchable from the pill menu and Settings page.
- **Token refresh** — handled by OpenCode, not this plugin. If an inactive account's access token has expired, quota may show `Sign-in needed` until that account is used/refreshed by OpenCode.

## Troubleshooting

- **Pills don't appear**
  - `opencode plugin list` should show `opencode-go-switcher`.
  - Check `~/.local/share/opencode/log/opencode.log` for the plugin entry and errors.
  - Reload the OpenCode window or restart OpenCode Desktop.
  - Make sure the plugin path in `opencode.jsonc` is absolute and matches your clone location.
- **Pill says `Go · Not signed in`** — no credential connection was found on the `opencode` integration. Check `opencode auth list`.
- **Settings shows `No saved OpenCode accounts found`** — OpenCode returned an empty credential list for the integration, or the RPC failed (`Unavailable`).
- **A status pill says `Unavailable`** — the plugin's RPC failed or the server restarted; previous data is kept and marked stale until the next successful refresh (automatic every 60 s, on window focus, or via Refresh).
- **Quota looks stale** — the status pill shows `May be stale`; click Refresh or switch to the plugin's Settings page to refresh manually.

## Development

```bash
npm install
npm test            # node --experimental-strip-types --test
npm run typecheck   # tsc -p tsconfig.json && tsc -p tsconfig.gui.json
npm run build       # vite build -> dist/gui-experimental.cjs
```

Project layout:

```
src/index.ts          Server plugin entry (RPC registration, event subscription)
src/rpc.ts            RPC contract and JSON schemas
src/server/accounts.ts   Read/activate OpenCode credentials
src/server/usage.ts      Go usage request, normalization, classification
src/server/service.ts    Cache, refresh/in-flight guards, switch serialization, events
src/gui.tsx           GUI plugin (ComposerPill, SettingsPage, Command, Style)
src/gui/format.ts     Reset time/percent/tone helpers
src/gui/i18n.ts       English and Chinese copy
src/gui/icons/switcher.svg  Plugin icon
dist/gui-experimental.cjs   Built GUI bundle (committed)
docs/VERIFICATION.md  Local verification record
```

To use a local checkout while editing, add the directory path to `~/.config/opencode/opencode.jsonc` as shown above. `npm run build -- --watch` rebuilds the GUI bundle on every change; OpenCode reloads the plugin's GUI in every window on rebuild. Restart OpenCode Desktop or reload the plugin if the Server part changed.

## Verification

See [`docs/VERIFICATION.md`](docs/VERIFICATION.md) for automated test results, live RPC switching checks, and the review history.

## License

No license has been added yet. If you plan to reuse or redistribute this code, contact the repository owner.
