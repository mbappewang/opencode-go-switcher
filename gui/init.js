// OpenCode Go Switcher, window half for OpenCode Desktop (Rune / Psychoscript).
// Composer pills, account commands and the settings page read the server part over its RPC
// (`opencode-go-switcher`: status / switchAccount / refresh). No token ever reaches this half.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const format = require("./format");

const RPC_ID = "opencode-go-switcher";
const PAGE_ID = "opencode-go-switcher";
const POLL_SECONDS = 60;
const FOCUS_THROTTLE_MS = 15000;
const MAX_ACCOUNT_COMMANDS = 8;

module.exports = plugin.defineWindow((ctx) => {
  const I18n = ctx.GetService("I18n");
  const Server = ctx.GetService("Server");
  const Layout = ctx.GetService("Layout");
  const System = ctx.GetService("System");
  const Toast = ctx.GetService("Toast");

  const changed = ctx.CreateSignal();

  let state = null;
  let loading = true;
  let failed = false;
  let busy = "";
  let requestSeq = 0;
  let appliedSeq = 0;
  let mutationSeq = 0;
  let lastFocusAt = 0;
  let reloadQueued = false;
  let disposed = false;
  let pollHandle = null;
  /** @type {Contribution[]} */
  let registrations = [];
  let registrationSignature = "";

  function fire() {
    changed.Fire();
  }

  function t(key, args) {
    return I18n.T(key, args || {});
  }

  function currentLocale() {
    return I18n.Locale().id;
  }

  function version(extra) {
    return [
      changed.Version(),
      currentLocale(),
      I18n.Direction(),
      loading ? 1 : 0,
      failed ? 1 : 0,
      busy,
      extra || "",
    ].join("|");
  }

  function unwrap(res) {
    if (!res || typeof res !== "object") return { ok: false, type: "", data: undefined };
    const body = res.json;
    let payload = body;
    if (body && typeof body === "object") {
      if (body.output !== undefined) {
        payload = body.output;
      } else if (body.data && typeof body.data === "object" && body.data.output !== undefined) {
        payload = body.data.output;
      }
    }
    if (res.ok === true) return { ok: true, type: "", data: payload };
    let type = "";
    if (body && typeof body === "object") {
      if (typeof body.type === "string") type = body.type;
      else if (body.data && typeof body.data === "object" && typeof body.data.type === "string") type = body.data.type;
    }
    if (!type && typeof res.error === "string") type = res.error;
    return { ok: false, type, data: undefined };
  }

  async function callRpc(method, input) {
    try {
      const res = await Server.RpcAsync(RPC_ID, method, input || {});
      return unwrap(res);
    } catch (error) {
      return { ok: false, type: String(error || ""), data: undefined };
    }
  }

  function stateOf(data) {
    if (data && typeof data === "object" && data.state && Array.isArray(data.state.accounts)) {
      return data.state;
    }
    if (data && typeof data === "object" && Array.isArray(data.accounts)) {
      return data;
    }
    return null;
  }

  function activeAccount() {
    const current = state;
    if (!current) return undefined;
    for (const account of current.accounts) {
      if (account.id === current.activeCredentialID) return account;
    }
    for (const account of current.accounts) {
      if (account.active) return account;
    }
    return undefined;
  }

  function accountByID(id) {
    if (!state) return undefined;
    for (const account of state.accounts) {
      if (account.id === id) return account;
    }
    return undefined;
  }

  function isCurrent(account) {
    const current = state;
    if (!current) return !!account.active;
    return account.active || account.id === current.activeCredentialID;
  }

  function statusKey(status) {
    if (status === "ok") return "statusOk";
    if (status === "rate_limited") return "rateLimited";
    if (status === "needs_login") return "needsLogin";
    if (status === "no_subscription") return "noSubscription";
    return "unavailable";
  }

  function usageTone(usage) {
    if (!usage) return "warning";
    if (usage.status === "ok") return "success";
    if (usage.status === "needs_login" || usage.status === "error") return "danger";
    return "warning";
  }

  function accountTone(account) {
    if (!account) return undefined;
    if (account.usage) {
      const tone = usageTone(account.usage);
      return tone === "success" ? undefined : tone;
    }
    if (account.credential === "needs_login" || account.credential === "unavailable") return "danger";
    return undefined;
  }

  function quotaSummary(account) {
    const windows = account.usage && account.usage.windows;
    if (windows) {
      const rolling = Math.round(format.rangePercent(windows.rolling.percent));
      const weekly = Math.round(format.rangePercent(windows.weekly.percent));
      const monthly = Math.round(format.rangePercent(windows.monthly.percent));
      return t("quota5hShort") + " " + rolling + "% · " + t("quotaWeeklyShort") + " " + weekly + "% · " + t("quotaMonthlyShort") + " " + monthly + "%";
    }
    if (account.usage) return t(statusKey(account.usage.status));
    if (account.credential === "needs_login") return t("needsLogin");
    if (account.credential === "unavailable") return t("unavailable");
    return "";
  }

  function parseMs(value) {
    return format.parseTime(value);
  }

  function formatShortReset(value) {
    const ms = parseMs(value);
    if (!Number.isFinite(ms)) return "—";
    const now = System.Now();
    return format.formatResetShort(
      ms,
      now,
      System.UtcOffset(ms),
      System.UtcOffset(now),
      I18n.Date(ms, "time"),
      I18n.Date(ms, "monthDay"),
    );
  }

  function formatFullReset(value) {
    const ms = parseMs(value);
    if (!Number.isFinite(ms)) return String(value || "—");
    return I18n.Date(ms, "monthDayYearTime");
  }

  function scheduleReload() {
    if (reloadQueued || disposed) return;
    reloadQueued = true;
    task.defer(() => {
      reloadQueued = false;
      if (!disposed) void loadStatus(false);
    });
  }

  async function loadStatus(force) {
    if (busy) return;
    const seq = ++requestSeq;
    const res = await callRpc("status", force ? { force: true } : {});
    if (disposed || busy || seq <= mutationSeq || seq <= appliedSeq) return;
    if (!res.ok) {
      appliedSeq = seq;
      failed = true;
      loading = false;
      registerAll();
      fire();
      return;
    }
    const next = stateOf(res.data);
    if (!next) {
      appliedSeq = seq;
      failed = true;
      loading = false;
      registerAll();
      fire();
      return;
    }
    appliedSeq = seq;
    state = next;
    failed = false;
    loading = false;
    registerAll();
    fire();
  }

  async function switchTo(credentialID) {
    if (busy) return;
    const target = accountByID(credentialID);
    const seq = ++requestSeq;
    mutationSeq = seq;
    busy = credentialID;
    fire();
    const res = await callRpc("switchAccount", { credentialID });
    if (disposed) return;
    if (res.ok) {
      const next = stateOf(res.data);
      if (next) state = next;
      failed = false;
      loading = false;
      Toast.Success(t("switchSuccess", { label: target ? target.label : credentialID }));
    } else {
      const type = String(res.type || "");
      Toast.Error(type.indexOf("not_found") >= 0 ? t("switchNotFound") : t("switchFailed"));
    }
    busy = "";
    registerAll();
    fire();
    if (!res.ok && !disposed) task.spawn(() => loadStatus(false));
  }

  async function refreshAccount(credentialID) {
    if (busy) return;
    const seq = ++requestSeq;
    mutationSeq = seq;
    busy = credentialID ? "refresh:" + credentialID : "refresh";
    fire();
    const res = await callRpc("refresh", credentialID ? { credentialID } : {});
    if (disposed) return;
    if (res.ok) {
      const next = stateOf(res.data);
      if (next) state = next;
      failed = false;
      loading = false;
      const accounts = next ? next.accounts : [];
      const selected = credentialID ? accounts.filter((account) => account.id === credentialID) : accounts;
      const staleOrFailed = selected.some((account) => account.usage && (account.usage.stale === true || account.usage.status === "error"));
      const refreshedOk = selected.some((account) => account.usage && (account.usage.status === "ok" || account.usage.status === "rate_limited"));
      if (staleOrFailed) Toast.Error(t("refreshStale"));
      else if (!refreshedOk) Toast.Error(t("refreshFailed"));
      else Toast.Success(t("refreshSuccess"));
    } else {
      Toast.Error(t("refreshFailed"));
    }
    busy = "";
    registerAll();
    fire();
    if (!res.ok && !disposed) task.spawn(() => loadStatus(false));
  }

  // ---- Composer pills -----------------------------------------------------------------------

  ctx.AddComposerPill({
    id: "account",
    order: 100,
    show: () => {
      changed.Version();
      const current = state;
      const active = activeAccount();
      let label;
      if (loading && !current) label = t("go") + " · " + t("loading");
      else if (!current && failed) label = t("go") + " · " + t("unavailable");
      else if (!active) label = t("go") + " · " + t("notSignedIn");
      else label = t("go") + " · " + active.label;
      const rows = [];
      if (current) {
        for (const account of current.accounts) {
          const activeRow = isCurrent(account);
          const row = {
            id: "account-" + account.id,
            label: activeRow ? account.label + " · " + t("current") : account.label,
            icon: "switcher",
            detail: quotaSummary(account),
          };
          const rowTone = activeRow ? "success" : accountTone(account);
          if (rowTone) row.tone = rowTone;
          if (!activeRow) row.run = () => { void switchTo(account.id); };
          rows.push(row);
        }
      }
      rows.push({
        id: "refresh",
        label: t("accountMenuRefresh"),
        icon: "refresh",
        run: () => { void refreshAccount(); },
      });
      rows.push({
        id: "settings",
        label: current && current.accounts.length > 0 ? t("accountMenuSettings") : t("openSettings"),
        icon: "settings",
        run: () => { Layout.OpenSettings(PAGE_ID); },
      });
      const view = {
        label,
        icon: "switcher",
        title: active && active.email ? active.label + " · " + active.email : label,
        rows,
      };
      const tone = accountTone(active);
      if (tone) view.tone = tone;
      return view;
    },
  });

  function addQuotaPill(id, order, withReset) {
    ctx.AddComposerPill({
      id,
      order,
      show: () => {
        changed.Version();
        const active = activeAccount();
        const windows = active && active.usage && active.usage.windows;
        if (!windows) return null;
        const window = windows[id];
        if (!window) return null;
        const percent = Math.round(format.rangePercent(window.percent));
        const short = id === "rolling" ? t("quota5hShort") : id === "weekly" ? t("quotaWeeklyShort") : t("quotaMonthlyShort");
        const label = withReset
          ? short + " " + percent + "% · " + t("resets") + " " + formatShortReset(window.resetsAt)
          : short + " " + percent + "%";
        const fullLabel = id === "rolling" ? t("quota5h") : id === "weekly" ? t("quotaWeekly") : t("quotaMonthly");
        const stale = active.usage.stale ? " · " + t("staleNote") : "";
        const title = fullLabel + " " + percent + "% · " + t("resets") + " " + formatFullReset(window.resetsAt) + stale;
        const tone = format.windowTone(window);
        if (tone === "success") return { label, title };
        return { label, title, icon: "warning", tone };
      },
    });
  }

  addQuotaPill("rolling", 101, true);
  addQuotaPill("weekly", 102, true);
  addQuotaPill("monthly", 103, false);

  ctx.AddComposerPill({
    id: "status",
    order: 104,
    show: () => {
      changed.Version();
      const current = state;
      if (!current) {
        if (!loading && failed) {
          return { label: t("unavailable"), icon: "error", tone: "danger", title: t("unavailable") };
        }
        return null;
      }
      if (failed) {
        return {
          label: t("unavailable"),
          icon: "warning",
          tone: "warning",
          title: t("unavailable") + " · " + t("staleNote"),
        };
      }
      const active = activeAccount();
      if (!active) return null;
      if (active.usage && active.usage.windows) {
        if (!active.usage.stale) return null;
        return {
          label: t("staleNote"),
          icon: "warning",
          tone: "warning",
          title: active.label + " · " + t("staleNote"),
        };
      }
      if (active.usage) {
        const key = statusKey(active.usage.status);
        if (active.usage.status === "ok") {
          return { label: t(key), icon: "switcher", tone: "success", title: active.label + " · " + t(key) };
        }
        const danger = active.usage.status === "needs_login" || active.usage.status === "error";
        return {
          label: t(key),
          icon: danger ? "error" : "warning",
          tone: danger ? "danger" : "warning",
          title: active.label + " · " + t(key),
        };
      }
      if (active.credential === "needs_login") {
        return { label: t("needsLogin"), icon: "error", tone: "danger", title: active.label };
      }
      if (active.credential === "unavailable") {
        return { label: t("unavailable"), icon: "error", tone: "danger", title: active.label };
      }
      return null;
    },
  });

  // ---- Settings page and commands -----------------------------------------------------------

  function meterNode(view, key, label, window) {
    const percent = Math.round(format.rangePercent(window.percent));
    const tone = format.windowTone(window);
    const pctColor = tone === "danger" ? "status-danger" : tone === "warning" ? "status-warning" : "text-weak";
    const fillColor = tone === "danger" ? "status-danger" : tone === "warning" ? "status-warning" : "status-success";
    return ui.col({ key, w: "full", gap: 4 }, [
      ui.row({ key: key + "-head", w: "full", gap: 8, align: "center" }, [
        ui.text(label, { key: key + "-label", size: 12, color: "text-weak", grow: 1 }),
        ui.text(percent + "%", {
          key: key + "-pct",
          size: 12,
          weight: tone === "success" ? "regular" : "semibold",
          color: pctColor,
          tabular: true,
        }),
      ]),
      ui.box({ key: key + "-track", w: "full", h: 4, radius: 2, fill: "surface-3", clip: true }, [
        ui.box({ key: key + "-fill", w: percent + "%", h: 4, radius: 2, fill: fillColor }),
      ]),
      ui.text(t("resets") + " " + formatFullReset(window.resetsAt), {
        key: key + "-reset",
        size: 12,
        color: "text-faint",
      }),
    ]);
  }

  function accountCard(view, account) {
    const current = isCurrent(account);
    const usage = account.usage;
    const meta = [account.email, account.orgName].filter((value) => value && value.length > 0).join(" · ");
    const children = [];
    const refreshBusy = busy === "refresh:" + account.id;
    const header = [
      ui.text(account.label, {
        key: "ogsw-card-name",
        size: 14,
        weight: "semibold",
        color: "text-strong",
        grow: 1,
        shrink: true,
        truncate: true,
      }),
    ];
    if (current) header.push(ui.badge({ key: "ogsw-card-current", text: t("current") }));
    if (!current) {
      header.push(
        ui.button({
          key: "ogsw-card-switch",
          text: busy === account.id ? t("switching") : t("switch"),
          variant: "contrast",
          size: "small",
          disabled: busy !== "",
          loading: busy === account.id,
          onPress: view.Handler(() => { void switchTo(account.id); }),
        }),
      );
    }
    header.push(
      ui.button({
        key: "ogsw-card-refresh",
        text: refreshBusy ? t("refreshing") : t("refresh"),
        icon: "refresh",
        variant: "neutral",
        size: "small",
        disabled: busy !== "",
        loading: refreshBusy,
        onPress: view.Handler(() => { void refreshAccount(account.id); }),
      }),
    );
    children.push(ui.row({ key: "ogsw-card-head", w: "full", gap: 8, align: "center", wrap: true }, header));
    if (meta.length > 0) {
      children.push(ui.text(meta, { key: "ogsw-card-meta", size: 12, color: "text-weak", wrap: true }));
    }
    if (usage) {
      children.push(
        ui.row({ key: "ogsw-card-status", w: "full", gap: 8, align: "center", wrap: true }, [
          ui.pill({
            key: "ogsw-card-status-pill",
            text: t(statusKey(usage.status)),
            tone: usageTone(usage),
          }),
        ]),
      );
      if (usage.windows) {
        children.push(ui.col({ key: "ogsw-card-meters", w: "full", gap: 10 }, [
          meterNode(view, "ogsw-meter-" + account.id + "-rolling", t("quota5h"), usage.windows.rolling),
          meterNode(view, "ogsw-meter-" + account.id + "-weekly", t("quotaWeekly"), usage.windows.weekly),
          meterNode(view, "ogsw-meter-" + account.id + "-monthly", t("quotaMonthly"), usage.windows.monthly),
        ]));
      }
      if (usage.stale) {
        children.push(ui.text(t("staleNote"), { key: "ogsw-card-stale", size: 12, color: "status-warning" }));
      }
    } else if (account.credential === "needs_login") {
      children.push(ui.pill({ key: "ogsw-card-cred", text: t("needsLogin"), tone: "danger" }));
    } else if (account.credential === "unavailable") {
      children.push(ui.pill({ key: "ogsw-card-cred", text: t("unavailable"), tone: "danger" }));
    }
    return ui.col(
      { key: "ogsw-card-" + account.id, w: "full", gap: 8, pad: 12, radius: 10, fill: "surface-1", border: "border-weak" },
      children,
    );
  }

  function buildSettingsPage(view) {
    const current = state;
    const children = [];
    if (!current || current.accounts.length === 0) {
      const title = loading && !current ? t("loading") : t("noAccounts");
      children.push(
        ui.settingsList({ key: "ogsw-empty", title: t("settingsSection") }, [
          ui.settingsRow({
            id: "ogsw-empty",
            title,
            description: failed && !current ? t("unavailable") : t("bindHint"),
          }),
        ]),
      );
      return ui.col({ key: "ogsw-page", w: "full", gap: 16 }, children);
    }
    children.push(ui.text(t("settingsSection"), { key: "ogsw-section", size: 12, weight: "semibold", color: "text-weak" }));
    for (const account of current.accounts) children.push(accountCard(view, account));
    let latest = 0;
    for (const account of current.accounts) {
      const fetchedAt = account.usage && account.usage.fetchedAt;
      if (typeof fetchedAt === "number" && fetchedAt > latest) latest = fetchedAt;
    }
    const footerRow = [
      ui.text(t("updatedAt") + " " + (latest > 0 ? I18n.Date(latest, "time") : "—"), {
        key: "ogsw-updated",
        size: 12,
        color: "text-faint",
        grow: 1,
      }),
    ];
    if (failed) footerRow.push(ui.text(t("unavailable"), { key: "ogsw-failed", size: 12, color: "status-warning" }));
    children.push(
      ui.col({ key: "ogsw-footer", w: "full", gap: 6 }, [
        ui.row({ key: "ogsw-footer-row", w: "full", gap: 8, align: "center", wrap: true }, footerRow),
        ui.text(t("bindHint"), { key: "ogsw-hint", size: 12, color: "text-weak", wrap: true }),
      ]),
    );
    return ui.col({ key: "ogsw-page", w: "full", gap: 16 }, children);
  }

  function registerAll() {
    const accounts = state ? state.accounts : [];
    const signature = JSON.stringify([
      currentLocale(),
      I18n.Direction(),
      accounts.map((account) => [account.id, account.label, account.email || "", account.orgName || ""]),
    ]);
    if (signature === registrationSignature) return;
    registrationSignature = signature;
    for (const contribution of registrations) {
      try {
        contribution.Withdraw();
      } catch (error) {
        // already withdrawn
      }
    }
    registrations = [];

    for (const account of accounts.slice(0, MAX_ACCOUNT_COMMANDS)) {
      const commandId = "switch-" + String(account.id).replace(/[^A-Za-z0-9_-]/g, "_");
      registrations.push(
        ctx.AddCommand({
          id: commandId,
          title: t("switchCommand", { label: account.label }),
          description: account.email || undefined,
          group: t("title"),
          enabled: () => {
            const current = accountByID(account.id);
            return !!current && !isCurrent(current) && busy === "";
          },
          run: () => {
            void switchTo(account.id);
          },
        }),
      );
    }

    registrations.push(
      ctx.AddCommand({
        id: "refresh",
        title: t("refreshCommand"),
        group: t("title"),
        enabled: () => busy === "" && !!state && state.accounts.length > 0,
        run: () => {
          void refreshAccount();
        },
      }),
    );

    registrations.push(
      ctx.AddSettingsPage({
        id: PAGE_ID,
        icon: "switcher",
        title: t("title"),
        description: t("settingsDescription"),
        render: (view) => view.Memo("ogsw-settings-page", version("settings"), () => buildSettingsPage(view)),
        renderActions: (view) =>
          view.Memo("ogsw-settings-actions", version("actions"), () =>
            ui.button({
              key: "ogsw-refresh-all",
              text: busy === "refresh" ? t("refreshing") : t("refreshAll"),
              icon: "refresh",
              variant: "neutral",
              disabled: busy !== "" || state === null,
              loading: busy === "refresh",
              onPress: view.Handler(() => { void refreshAccount(); }),
            }),
          ),
      }),
    );
  }

  // ---- Wiring -------------------------------------------------------------------------------

  ctx.Disposing.Connect(() => {
    disposed = true;
    if (pollHandle) {
      task.cancel(pollHandle);
      pollHandle = null;
    }
  });

  I18n.Changed.Connect(() => {
    registerAll();
    fire();
  });

  ctx.FocusChanged.Connect((focused) => {
    if (!focused) return;
    const now = System.Now();
    if (now - lastFocusAt < FOCUS_THROTTLE_MS) return;
    lastFocusAt = now;
    void loadStatus(false);
  });

  Server.OnEvent("credential.", { server: "*" }).Connect(() => scheduleReload());
  Server.OnEvent("integration.", { server: "*" }).Connect(() => scheduleReload());

  registerAll();
  task.spawn(() => loadStatus(false));
  pollHandle = task.spawn(async () => {
    while (!disposed) {
      await task.wait(POLL_SECONDS);
      if (disposed) break;
      await loadStatus(false);
    }
  });
});
