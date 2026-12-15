import test from "node:test"
import assert from "node:assert/strict"
import { I18N } from "./i18n.ts"

test("en and zh dictionaries have the same keys and required copy", () => {
  assert.ok(I18N.en && I18N.zh)
  assert.deepEqual(Object.keys(I18N.en).sort(), Object.keys(I18N.zh).sort())
  const required = [
    "title", "settingsDescription", "settingsSection", "accountMenuRefresh", "accountMenuSettings",
    "switchCommand", "refreshCommand", "loading", "notSignedIn", "unavailable", "current", "switch",
    "switching", "refresh", "refreshing", "refreshAll", "updatedAt", "statusOk", "rateLimited",
    "needsLogin", "noSubscription", "staleNote", "quota5h", "quotaWeekly", "quotaMonthly",
    "quota5hShort", "quotaWeeklyShort", "quotaMonthlyShort", "resets", "switchSuccess",
    "refreshSuccess", "refreshStale", "switchFailed", "switchNotFound", "refreshFailed", "bindHint", "noAccounts", "openSettings",
  ] as const
  for (const key of required) {
    assert.equal(typeof I18N.en[key as keyof typeof I18N.en], "string", `en ${key}`)
    assert.equal(typeof I18N.zh[key as keyof typeof I18N.zh], "string", `zh ${key}`)
    assert.ok(I18N.en[key as keyof typeof I18N.en].length > 0, `en ${key} empty`)
    assert.ok(I18N.zh[key as keyof typeof I18N.zh].length > 0, `zh ${key} empty`)
  }
})
