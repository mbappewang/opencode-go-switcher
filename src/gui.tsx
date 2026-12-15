import { For, Show, createSignal, onCleanup } from "solid-js"
import {
  Command,
  ComposerPill,
  Plugin,
  SettingsPage,
  Style,
  type ComposerPillRow,
  type ComposerPillTone,
  type ComposerPillView,
  type IconName,
} from "@opencode/plugin/gui"
import { Switcher } from "./rpc.ts"
import { formatResetFull, formatResetShort, rangePercent, windowTone } from "./gui/format.ts"
import { I18N, type I18nKey } from "./gui/i18n.ts"
import switcher from "./gui/icons/switcher.svg?raw"

type UsageWindow = { status: string; percent: number; resetsAt: string }
type UsageWindows = { rolling: UsageWindow; weekly: UsageWindow; monthly: UsageWindow }
type UsageStatus = "ok" | "rate_limited" | "needs_login" | "no_subscription" | "error"
type UsageState = { status: UsageStatus; limited: boolean; windows?: UsageWindows; fetchedAt?: number; stale: boolean }
type AccountState = {
  id: string
  label: string
  email: string
  orgName: string
  active: boolean
  credential: "ok" | "needs_login" | "unavailable"
  usage?: UsageState
}
type SwitcherState = { activeCredentialID: string; accounts: AccountState[] }
type RpcClient = {
  status(input: { force?: boolean }, options?: { signal?: AbortSignal }): Promise<SwitcherState>
  switchAccount(input: { credentialID: string }, options?: { signal?: AbortSignal }): Promise<{ state: SwitcherState }>
  refresh(input: { credentialID?: string }, options?: { signal?: AbortSignal }): Promise<{ state: SwitcherState }>
  events?: {
    on?: (
      name: string,
      handler: (event: { data?: { reason?: string } }) => void,
      options?: { signal?: AbortSignal },
    ) => (() => void) | void
  }
}

type Params = Record<string, string | number | boolean>

const POLL_MS = 60_000
const FOCUS_THROTTLE_MS = 15_000

const CSS = `
.ogsw-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ogsw-badge { font-size: 11px; line-height: 16px; padding: 1px 6px; border-radius: 999px; background: var(--v2-background-bg-accent, rgba(127,127,127,.18)); color: var(--v2-text-text-contrast, inherit); }
.ogsw-meta { color: var(--v2-text-text-muted, #777); font-size: 12px; margin-top: 2px; word-break: break-word; }
.ogsw-status { display: inline-block; margin-top: 6px; font-size: 11px; padding: 1px 6px; border-radius: 999px; border: 1px solid var(--v2-border-border-base, rgba(127,127,127,.35)); color: var(--v2-text-text-muted, #777); }
.ogsw-status[data-tone="success"] { color: var(--v2-state-fg-success, #1a7f37); border-color: var(--v2-state-border-success, currentColor); }
.ogsw-status[data-tone="warning"] { color: var(--v2-state-fg-warning, #9a6700); border-color: var(--v2-state-border-warning, currentColor); }
.ogsw-status[data-tone="danger"] { color: var(--v2-state-fg-danger, #cf222e); border-color: var(--v2-state-border-danger, currentColor); }
.ogsw-meters { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; max-width: 420px; }
.ogsw-meter-head { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; color: var(--v2-text-text-muted, #777); }
.ogsw-meter-pct[data-tone="danger"] { color: var(--v2-state-fg-danger, #cf222e); font-weight: 600; }
.ogsw-meter-pct[data-tone="warning"] { color: var(--v2-state-fg-warning, #9a6700); font-weight: 600; }
.ogsw-meter-track { height: 4px; border-radius: 999px; background: var(--v2-border-border-muted, rgba(127,127,127,.25)); overflow: hidden; margin-top: 2px; }
.ogsw-meter-fill { height: 100%; border-radius: 999px; background: var(--v2-state-fg-success, #1a7f37); }
.ogsw-meter-fill[data-tone="warning"] { background: var(--v2-state-fg-warning, #9a6700); }
.ogsw-meter-fill[data-tone="danger"] { background: var(--v2-state-fg-danger, #cf222e); }
.ogsw-meter-reset { font-size: 11px; color: var(--v2-text-text-faint, #999); margin-top: 2px; }
.ogsw-stale { margin-top: 6px; font-size: 11px; color: var(--v2-state-fg-warning, #9a6700); }
.ogsw-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 11px; color: var(--v2-text-text-faint, #999); padding: 0 2px; }
.ogsw-hint { font-size: 12px; color: var(--v2-text-text-muted, #777); margin-top: 10px; line-height: 1.5; }
.ogsw-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
`

export default Plugin.define({
  icons: { switcher },
  i18n: I18N,
  setup(ctx) {
    const ui = ctx.ui
    const t = (key: I18nKey, params?: Params): string => ctx.t(key, params)
    const rpc = (): RpcClient => ctx.client.rpc(Switcher) as unknown as RpcClient
    const locale = () => ctx.locale.locale()

    const [state, setState] = createSignal<SwitcherState | null>(null)
    const [loading, setLoading] = createSignal(true)
    const [failed, setFailed] = createSignal(false)
    const [busy, setBusy] = createSignal("")
    let loadSeq = 0
    let lastFocusAt = 0

    function activeAccount(): AccountState | undefined {
      const current = state()
      if (!current) return undefined
      return current.accounts.find((account) => account.id === current.activeCredentialID)
        ?? current.accounts.find((account) => account.active)
    }

    function accountByID(id: string): AccountState | undefined {
      return state()?.accounts.find((account) => account.id === id)
    }

    function isCurrent(account: AccountState): boolean {
      const current = state()
      if (!current) return account.active
      return account.active || account.id === current.activeCredentialID
    }

    function statusKey(status: UsageStatus): I18nKey {
      switch (status) {
        case "ok": return "statusOk"
        case "rate_limited": return "rateLimited"
        case "needs_login": return "needsLogin"
        case "no_subscription": return "noSubscription"
        default: return "unavailable"
      }
    }

    function usageTone(usage?: UsageState): ComposerPillTone {
      if (!usage) return "warning"
      if (usage.status === "ok") return "success"
      if (usage.status === "rate_limited" || usage.status === "needs_login") return "danger"
      return "warning"
    }

    function accountTone(account?: AccountState): ComposerPillTone | undefined {
      if (!account) return undefined
      if (account.usage) {
        const tone = usageTone(account.usage)
        return tone === "success" ? undefined : tone
      }
      if (account.credential === "needs_login" || account.credential === "unavailable") return "danger"
      return undefined
    }

    function quotaSummary(account: AccountState): string {
      const windows = account.usage?.windows
      if (windows) {
        const rolling = Math.round(rangePercent(windows.rolling.percent))
        const weekly = Math.round(rangePercent(windows.weekly.percent))
        const monthly = Math.round(rangePercent(windows.monthly.percent))
        return `${t("quota5hShort")} ${rolling}% · ${t("quotaWeeklyShort")} ${weekly}% · ${t("quotaMonthlyShort")} ${monthly}%`
      }
      if (account.usage) return t(statusKey(account.usage.status))
      if (account.credential === "needs_login") return t("needsLogin")
      if (account.credential === "unavailable") return t("unavailable")
      return ""
    }

    async function loadStatus(force = false): Promise<void> {
      const seq = ++loadSeq
      try {
        const next = await rpc().status({ force }, { signal: ctx.signal })
        if (seq !== loadSeq || ctx.signal.aborted) return
        setState(next)
        setFailed(false)
        setLoading(false)
      } catch {
        if (ctx.signal.aborted || seq !== loadSeq) return
        setFailed(true)
        setLoading(false)
      }
    }

    async function switchTo(credentialID: string): Promise<void> {
      if (busy()) return
      const target = accountByID(credentialID)
      setBusy(credentialID)
      try {
        const result = await rpc().switchAccount({ credentialID }, { signal: ctx.signal })
        setState(result.state)
        setFailed(false)
        ctx.toast.show({
          variant: "success",
          title: t("switchSuccess", { label: target?.label ?? credentialID }),
        })
      } catch {
        ctx.toast.show({ variant: "error", title: t("switchFailed") })
        void loadStatus()
      } finally {
        setBusy("")
      }
    }

    async function refreshAccount(credentialID?: string): Promise<void> {
      if (busy()) return
      setBusy(credentialID ? `refresh:${credentialID}` : "refresh")
      try {
        const result = await rpc().refresh(credentialID ? { credentialID } : {}, { signal: ctx.signal })
        setState(result.state)
        setFailed(false)
        ctx.toast.show({ variant: "success", title: t("refreshSuccess") })
      } catch {
        ctx.toast.show({ variant: "error", title: t("refreshFailed") })
      } finally {
        setBusy("")
      }
    }

    ctx.add(Style, CSS)
    void loadStatus()

    const timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") void loadStatus()
    }, POLL_MS)
    onCleanup(() => clearInterval(timer))

    if (typeof document !== "undefined") {
      const onVisible = () => {
        if (document.visibilityState === "visible") void loadStatus()
      }
      const onFocus = () => {
        const now = Date.now()
        if (now - lastFocusAt < FOCUS_THROTTLE_MS) return
        lastFocusAt = now
        void loadStatus()
      }
      document.addEventListener("visibilitychange", onVisible)
      window.addEventListener("focus", onFocus)
      onCleanup(() => {
        document.removeEventListener("visibilitychange", onVisible)
        window.removeEventListener("focus", onFocus)
      })
    }

    try {
      const stop = rpc().events?.on?.("changed", () => {
        if (!ctx.signal.aborted) void loadStatus()
      }, { signal: ctx.signal })
      if (typeof stop === "function") onCleanup(stop)
    } catch {}

    ctx.add(ComposerPill, {
      id: "account",
      order: 100,
      show: (): ComposerPillView | undefined => {
        const current = state()
        const active = activeAccount()
        let label: string
        if (loading() && !current) label = `${t("go")} · ${t("loading")}`
        else if (!current && failed()) label = `${t("go")} · ${t("unavailable")}`
        else if (!active) label = `${t("go")} · ${t("notSignedIn")}`
        else label = `${t("go")} · ${active.label}`
        const rows: ComposerPillRow[] = []
        if (current) {
          for (const account of current.accounts) {
            const activeRow = isCurrent(account)
            rows.push({
              id: `account-${account.id}`,
              label: activeRow ? `${account.label} · ${t("current")}` : account.label,
              icon: ctx.icons.switcher,
              tone: activeRow ? "success" : accountTone(account),
              detail: quotaSummary(account),
              ...(activeRow ? {} : { run: () => { void switchTo(account.id) } }),
            })
          }
        }
        rows.push({
          id: "refresh",
          label: t("accountMenuRefresh"),
          icon: "refresh" as IconName,
          run: () => { void refreshAccount() },
        })
        rows.push({
          id: "settings",
          label: t("accountMenuSettings"),
          icon: "settings-gear" as IconName,
          run: () => ctx.layout.settings(ctx.id),
        })
        const view: ComposerPillView = {
          label,
          icon: ctx.icons.switcher,
          title: active?.email ? `${active.label} · ${active.email}` : label,
          rows,
        }
        const tone = accountTone(active)
        return tone ? { ...view, tone } : view
      },
    })

    const addQuotaPill = (id: "rolling" | "weekly" | "monthly", order: number, withReset: boolean) => {
      ctx.add(ComposerPill, {
        id,
        order,
        show: (): ComposerPillView | undefined => {
          const windows = activeAccount()?.usage?.windows
          if (!windows) return undefined
          const window = windows[id]
          const percent = Math.round(rangePercent(window.percent))
          const short = id === "rolling" ? t("quota5hShort") : id === "weekly" ? t("quotaWeeklyShort") : t("quotaMonthlyShort")
          const label = withReset
            ? `${short} ${percent}% · ${t("resets")} ${formatResetShort(window.resetsAt, new Date())}`
            : `${short} ${percent}%`
          const fullLabel = id === "rolling" ? t("quota5h") : id === "weekly" ? t("quotaWeekly") : t("quotaMonthly")
          const title = `${fullLabel} ${percent}% · ${t("resets")} ${formatResetFull(window.resetsAt, locale())}`
          const tone = windowTone(window)
          const base: ComposerPillView = { label, title }
          if (tone === "success") return base
          return { ...base, icon: "warning" as IconName, tone }
        },
      })
    }
    addQuotaPill("rolling", 101, true)
    addQuotaPill("weekly", 102, true)
    addQuotaPill("monthly", 103, false)

    ctx.add(ComposerPill, {
      id: "status",
      order: 104,
      show: (): ComposerPillView | undefined => {
        const current = state()
        if (!current) {
          if (!loading() && failed()) return { label: t("unavailable"), icon: "circle-exclamation" as IconName, tone: "danger", title: t("unavailable") }
          return undefined
        }
        const active = activeAccount()
        if (!active) return undefined
        if (active.usage?.windows) return undefined
        if (active.usage) {
          const key = statusKey(active.usage.status)
          const danger = active.usage.status === "needs_login" || active.usage.status === "error"
          return {
            label: t(key),
            icon: (danger ? "circle-exclamation" : "warning") as IconName,
            tone: danger ? "danger" : "warning",
            title: `${active.label} · ${t(key)}`,
          }
        }
        if (active.credential === "needs_login") return { label: t("needsLogin"), icon: "circle-exclamation" as IconName, tone: "danger", title: active.label }
        if (active.credential === "unavailable") return { label: t("unavailable"), icon: "circle-exclamation" as IconName, tone: "danger", title: active.label }
        return undefined
      },
    })

    const Meter = (props: { label: string; window: UsageWindow }) => {
      const percent = () => Math.round(rangePercent(props.window.percent))
      const tone = () => windowTone(props.window)
      return (
        <div class="ogsw-meter">
          <div class="ogsw-meter-head">
            <span>{props.label}</span>
            <span class="ogsw-meter-pct" data-tone={tone()}>{percent()}%</span>
          </div>
          <div class="ogsw-meter-track">
            <div class="ogsw-meter-fill" data-tone={tone()} style={{ width: `${percent()}%` }} />
          </div>
          <div class="ogsw-meter-reset">{t("resets")} {formatResetFull(props.window.resetsAt, locale())}</div>
        </div>
      )
    }

    const AccountDescription = (props: { account: AccountState }) => {
      const usage = () => props.account.usage
      const windows = () => usage()?.windows
      return (
        <>
          <span class="ogsw-meta">
            {[props.account.email, props.account.orgName].filter((value) => value.length > 0).join(" · ")}
          </span>
          <Show when={usage()}>
            {(current) => (
              <div>
                <span class="ogsw-status" data-tone={usageTone(current())}>
                  {t(statusKey(current().status))}
                </span>
                <Show when={windows()}>
                  {(items) => (
                    <div class="ogsw-meters">
                      <Meter label={t("quota5h")} window={items().rolling} />
                      <Meter label={t("quotaWeekly")} window={items().weekly} />
                      <Meter label={t("quotaMonthly")} window={items().monthly} />
                    </div>
                  )}
                </Show>
                <Show when={current().stale}>
                  <div class="ogsw-stale">{t("staleNote")}</div>
                </Show>
              </div>
            )}
          </Show>
        </>
      )
    }

    ctx.add(SettingsPage, {
      id: "opencode-go-switcher",
      icon: ctx.icons.switcher,
      get title() {
        return ctx.t("title")
      },
      get entries() {
        return [{ id: "accounts", title: ctx.t("settingsSection") }]
      },
      render: () => {
        const latest = () => {
          let value = 0
          for (const account of state()?.accounts ?? []) {
            const fetchedAt = account.usage?.fetchedAt
            if (typeof fetchedAt === "number" && fetchedAt > value) value = fetchedAt
          }
          return value
        }
        const footer = (
          <div>
            <div class="ogsw-footer">
              <span>
                {t("updatedAt")} {latest() > 0 ? new Date(latest()).toLocaleTimeString(locale()) : "—"}
              </span>
            </div>
            <div class="ogsw-hint">{t("bindHint")}</div>
          </div>
        )
        return (
          <ui.SettingsLayout
            title={t("title")}
            description={t("settingsDescription")}
            actions={
              <ui.Button
                variant="neutral"
                icon="refresh"
                busy={busy() === "refresh"}
                disabled={busy() !== "" || state() === null}
                onClick={() => { void refreshAccount() }}
              >
                {t("refreshAll")}
              </ui.Button>
            }
          >
            <ui.SettingsSection title={t("settingsSection")} footer={footer}>
              <Show
                when={state()?.accounts.length}
                fallback={
                  <ui.SettingsRow
                    id="accounts"
                    title={loading() && !state() ? t("loading") : t("noAccounts")}
                    description={failed() && !state() ? t("unavailable") : t("bindHint")}
                  />
                }
              >
                <For each={state()?.accounts ?? []}>
                  {(account) => (
                    <ui.SettingsRow
                      id={`account-${account.id}`}
                      title={
                        <span class="ogsw-head">
                          <span>{account.label}</span>
                          <Show when={isCurrent(account)}>
                            <span class="ogsw-badge">{t("current")}</span>
                          </Show>
                        </span>
                      }
                      description={<AccountDescription account={account} />}
                    >
                      <div class="ogsw-actions">
                        <ui.Button
                          variant={isCurrent(account) ? "neutral" : "contrast"}
                          size="small"
                          disabled={isCurrent(account) || busy() !== ""}
                          busy={busy() === account.id}
                          onClick={() => { void switchTo(account.id) }}
                        >
                          {isCurrent(account) ? t("current") : busy() === account.id ? t("switching") : t("switch")}
                        </ui.Button>
                        <ui.Button
                          variant="neutral"
                          size="small"
                          icon="refresh"
                          disabled={busy() !== ""}
                          busy={busy() === `refresh:${account.id}`}
                          onClick={() => { void refreshAccount(account.id) }}
                        >
                          {t("refresh")}
                        </ui.Button>
                      </div>
                    </ui.SettingsRow>
                  )}
                </For>
              </Show>
            </ui.SettingsSection>
          </ui.SettingsLayout>
        )
      },
    })

    for (let index = 0; index < 8; index += 1) {
      ctx.add(Command, () => {
        const current = state()
        const account = current?.accounts[index]
        if (!account) return undefined
        return {
          id: `switch-account-${index}`,
          title: ctx.t("switchCommand", { label: account.label }),
          description: account.email || undefined,
          group: ctx.t("title"),
          enabled: !isCurrent(account) && busy() === "",
          run: () => { void switchTo(account.id) },
        }
      })
    }

    ctx.add(Command, () => ({
      id: "refresh",
      title: ctx.t("refreshCommand"),
      group: ctx.t("title"),
      enabled: busy() === "" && (state()?.accounts.length ?? 0) > 0,
      run: () => { void refreshAccount() },
    }))
  },
})
