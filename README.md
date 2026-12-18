# opencode-go-switcher

An OpenCode Desktop plugin that lets you switch between multiple saved **OpenCode Go** accounts from the composer and keep an eye on their 5-hour, weekly, and monthly quota.

It works with OpenCode's own credential store: accounts are added and signed in through OpenCode, and the plugin switches the active account through OpenCode's native credential activation API. No second token store, no copied credentials, no restart.

```
Go · Main    5h 11% · resets 17:56    Wk 10% · resets 12/22 08:00    Mo 5%
```

> **Version 0.2** targets **OpenCode Desktop 2.6.3 (Rune)** and its Psychoscript GUI plugin format (`gui/plugin.toml` + `gui/init.js`). OpenCode Desktop 2.6 no longer loads the old Electron/Solid `.cjs` GUI bundles used by 0.1. See [Upgrading from 0.1](#upgrading-from-01).

![Composer quota pills](docs/screenshots/composer-pills.png)

## Features

- **Quota pills above the composer**
  - `Go · <account>`: the active account; click to open the account menu.
  - `5h 11% · resets 17:56`: 5-hour rolling window with its reset time.
  - `Wk 10% · resets 12/22 08:00`: weekly window with its reset time.
  - `Mo 5%`: monthly window (percent only; full reset time is in the tooltip and Settings).
  - Reset times use the app's local time format: time only when the reset is later today, otherwise date + time. Hover a pill for the full local date and time.
  - Windows at 80%+ show a warning tone; 100% / rate-limited show a warning icon and danger tone.
  - When quota cannot be shown, a status pill appears instead: `Sign-in needed`, `No Go subscription`, `Unavailable`, or `May be stale`.
- **Account menu** — click the account pill to see every saved account with a quota summary. Pick another account to switch globally, refresh quota, or open the Settings page.
- **Settings page** — **OpenCode Go accounts** shows one card per saved account with its label, email, workspace, status badge, three quota meters (percent, status, full local reset time), and **Switch** / **Refresh** buttons. A **Refresh all** button sits in the page header; a footer shows the last update time and a reminder that account setup is done in OpenCode itself.
- **Command palette** — one `Switch OpenCode Go account: <label>` command per saved account, plus `Refresh OpenCode Go quota`.
- **Feedback** — native toasts report switch/refresh results; a failed refresh with cached data says so instead of claiming success.
- **Bilingual UI** — English and Simplified Chinese copy (other OpenCode locales fall back to English).

## Requirements

- **OpenCode Desktop 2.6.3** (Rune). Not compatible with the 2.5.x Electron desktop or the TUI.
- At least one account saved under OpenCode's `opencode` integration (two or more for switching between them). Accounts need an active OpenCode Go subscription for quota to be displayed.
- No build step for installation: the app loads `gui/plugin.toml` and `gui/*.js` directly.
- Node.js 20+ is only needed to run this repository's tests.

## Installation

### Option 1 — clone locally and point OpenCode at the directory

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

Confirm it is listed:

```bash
opencode plugin list
# should include:
# opencode-go-switcher   local   /Users/<you>/.config/opencode/local-plugins/opencode-go-switcher
```

OpenCode Desktop loads the GUI half from the package's `./gui-experimental` export (`./gui/plugin.toml`). Because this is a local plugin, the app asks you to enable it once; the trust dialog lists its single declared capability, `server-write`. Enable it and the pills appear above the composer. If the app was already running, restart OpenCode Desktop (or run `opencode service restart`) so the plugin manifest is re-read, then approve the prompt. Editing files in `gui/` changes the plugin's file hash, so the app asks again after edits.

### Option 2 — install with the OpenCode CLI

```bash
opencode plugin add github:mbappewang/opencode-go-switcher
```

If the pills do not appear right away, restart OpenCode Desktop and approve the plugin's trust prompt.

### Updating

```bash
cd ~/.config/opencode/local-plugins/opencode-go-switcher
git pull
```

Restart OpenCode Desktop after updating so the new server/RPC code and GUI manifest are loaded, then approve the trust prompt if the plugin hash changed.

### Uninstalling

Remove the entry from `plugins` in `~/.config/opencode/opencode.jsonc` (or switch the plugin off in **Settings › Extensions › Plugins**).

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

![OpenCode Go accounts settings](docs/screenshots/settings.png)

Open **Settings → OpenCode Go accounts** (or use the pill menu). Each account shows:

| Element | Meaning |
| --- | --- |
| Label + **Current** badge | The credential label from OpenCode and whether it is the active account |
| Email / workspace | Account email and workspace name from the credential metadata |
| Status badge | `OK`, `Rate limited`, `Sign-in needed`, `No Go subscription`, `Unavailable` |
| 5h / weekly / monthly meters | Percent used, warning color at 80%+, danger at 100% / rate-limited, full local reset time |
| **Switch to this account** | Shown for non-current accounts; activates that credential (disabled while busy) |
| **Refresh** | Re-fetches that account's quota |
| **Refresh all** (page header) | Re-fetches all accounts' quota |
| **Updated** (footer) | Time of the most recent successful quota response |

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

One package with a Server part, a GUI part (Psychoscript), and an RPC contract:

- **Server** (`src/index.ts`, `src/server/`):
  - lists credential connections from OpenCode's `opencode` integration (`ctx.integration.get` / `connection.active` / `connection.resolve`),
  - reads each credential's access token in server memory only and queries the Go usage endpoint (8 s timeout), normalizing the `rolling` / `weekly` / `monthly` windows and caching results for 60 s per credential,
  - switches accounts by calling `ctx.credential.activate({ credentialID })`, serialized against concurrent switches,
  - subscribes to `credential.switched`, `credential.updated`, and `integration.updated` events to invalidate caches and notify the UI,
  - never returns tokens or credential metadata outside the fields in the RPC schema.
- **RPC** (`src/rpc.ts`): `status`, `switchAccount`, `refresh`, and a `changed` event. Unchanged from 0.1.
- **GUI** (`gui/`, Psychoscript window half):
  - `gui/plugin.toml` — manifest: id, contract 1.20, capability `server-write`; `gui/init.js` is loaded by the app as a CommonJS plugin (`require("@opencode/plugin")`, `require("@opencode/ui")`),
  - composer pill contributions for the account pill, 5h/weekly/monthly quota pills, and the status pill,
  - a Settings page contribution (with a `Refresh all` header action) built from declarative `ui.*` nodes and semantic theme colors, so it follows the app's light/dark palette,
  - reactive Command contributions,
  - `gui/format.js` for quota tone and reset-time presentation, `gui/locales/{en,zh}.json` for copy, `gui/icons/*.svg` for `currentColor` icons.

Switching only changes which saved credential is active. Adding, removing, or re-authenticating accounts is left to OpenCode itself.

## Privacy and security

- The plugin never writes, deletes, or modifies OpenCode credentials; it only calls the native activation API.
- Access tokens are read in the Server process only to query the Go usage endpoint. Tokens are never persisted by the plugin, never returned over RPC, never sent to the GUI, and never written to logs.
- The RPC/GUI state contains only credential IDs, labels, email/workspace names, quota numbers, reset times, and status codes.
- The only network request the plugin makes is `GET https://opencode.ai/inference/go/v1/usage`.
- The GUI half declares only the `server-write` capability, used to call the plugin's own RPC methods.
- No telemetry, no analytics, no external assets.

## Limitations

- **Manual switching only** — no automatic failover on 429 or quota exhaustion.
- **Desktop GUI + Server only** — no terminal UI (TUI) part in this version.
- **Experimental GUI API** — built and tested against OpenCode Desktop 2.6.3 (plugin contract 1.20) and `@opencode/plugin` 2.6.3. A future OpenCode release that changes the Psychoscript plugin API may need an update.
- **Account management is OpenCode's job** — the plugin cannot add or re-authenticate accounts; use OpenCode's own flow (`opencode auth login` etc.).
- **More than 8 accounts** — the command palette registers up to 8 per-account switch commands; additional accounts remain switchable from the pill menu and Settings page.
- **Token refresh** — handled by OpenCode, not this plugin. If an inactive account's access token has expired, quota may show `Sign-in needed` until that account is used/refreshed by OpenCode.

## Troubleshooting

- **Pills don't appear**
  - `opencode plugin list` should show `opencode-go-switcher`.
  - Check `~/.local/share/opencode/log/opencode.log` for the plugin entry. After upgrading from 0.1, log lines mentioning `legacy Electron .cjs GUI bundle` or `Unsupported ./gui-experimental target .../dist/gui-experimental.cjs` mean the background service still holds the old manifest — restart OpenCode Desktop (or `opencode service restart`).
  - Make sure the plugin is enabled in the app's trust prompt and switched on under **Settings › Extensions › Plugins**.
  - Make sure the plugin path in `opencode.jsonc` is absolute and matches your clone location.
- **Pill says `Go · Not signed in`** — no credential connection was found on the `opencode` integration. Check `opencode auth list`.
- **Settings shows `No saved OpenCode accounts found`** — OpenCode returned an empty credential list for the integration, or the RPC failed (`Unavailable`).
- **A status pill says `Unavailable`** — the plugin's RPC failed or the server restarted; previous data is kept and marked stale until the next successful refresh (automatic every 60 s, on window focus, or via Refresh).
- **Quota looks stale** — the status pill shows `May be stale`; click Refresh or switch to the plugin's Settings page to refresh manually.

## Upgrading from 0.1

- OpenCode Desktop 2.6 replaced the Electron/Solid GUI plugin SDK (`.cjs` bundles built with `@opencode/plugin/gui`) with the Rune/Psychoscript plugin format (`plugin.toml` + CommonJS `init.js`, declarative `ui.*` nodes, `AddComposerPill` / `AddSettingsPage` / `AddCommand`). The old `src/gui.tsx`, Vite build and `dist/gui-experimental.cjs` are gone; the GUI now lives in `gui/`.
- The server part, RPC contract and account data are unchanged; no state needs to be migrated.
- After pulling 0.2, restart OpenCode Desktop so the server re-reads the package's `./gui-experimental` export and loads `gui/plugin.toml`, then approve the trust prompt (its file hash changed).
- Install dependencies again (`npm install`) if you run the repository's tests.

## Development

```bash
npm install
npm test            # node --experimental-strip-types --test: server, RPC, format helpers, locales, manifest & static GUI checks
npm run typecheck   # tsc -p tsconfig.json
```

Project layout:

```
src/index.ts             Server plugin entry (Plugin.define, RPC registration, event subscription)
src/rpc.ts               RPC contract and JSON schemas
src/server/accounts.ts   Read/activate OpenCode credentials
src/server/usage.ts      Go usage request, normalization, classification
src/server/service.ts    Cache, refresh/in-flight guards, switch serialization, events
gui/plugin.toml          Psychoscript manifest: id, contract 1.20, capability server-write
gui/init.js              Window half: composer pills, account menu, settings page, commands
gui/format.js            Reset time/percent/tone helpers
gui/locales/en.json      English copy
gui/locales/zh.json      Simplified Chinese copy
gui/icons/*.svg          Plugin icons (currentColor)
tests/                   Node tests for format helpers, locales, manifest & static GUI checks
docs/screenshots/        README screenshots (fixture data)
docs/VERIFICATION.md     Verification record
```

To use a local checkout while editing, add the directory path to `~/.config/opencode/opencode.jsonc` as shown above. The app watches `gui/` files and asks to re-enable after edits. Restart OpenCode Desktop or the background service if the server part changed.

Quick preview without enabling the plugin in your main app (uses a built-in fixture scene and does not touch your data):

```bash
/Applications/OpenCode.app/Contents/MacOS/OpenCode \
  --plugin-dir "$PWD/gui" \
  --scene session \
  --snap /tmp/go-switcher.png --whole-window --size 1400x900 --at 3
```

`--plugin-index --plugin-dir <folder>` prints the plugin's load state and registered contributions.

## Verification

See [`docs/VERIFICATION.md`](docs/VERIFICATION.md) for automated test results, live RPC switching checks, and the 2.6.3 migration record.

## License

[MIT](LICENSE) © mbappewang
