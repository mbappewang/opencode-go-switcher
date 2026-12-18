const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const en = JSON.parse(fs.readFileSync(path.join(root, "gui/locales/en.json"), "utf8"));
const zh = JSON.parse(fs.readFileSync(path.join(root, "gui/locales/zh.json"), "utf8"));

test("en and zh catalogs have the same keys and required copy", () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  const required = [
    "go", "title", "settingsDescription", "settingsSection", "accountMenuRefresh", "accountMenuSettings",
    "switchCommand", "refreshCommand", "loading", "notSignedIn", "unavailable", "current", "switch",
    "switching", "refresh", "refreshing", "refreshAll", "updatedAt", "statusOk", "rateLimited",
    "needsLogin", "noSubscription", "staleNote", "quota5h", "quotaWeekly", "quotaMonthly",
    "quota5hShort", "quotaWeeklyShort", "quotaMonthlyShort", "resets", "switchSuccess",
    "refreshSuccess", "refreshStale", "switchFailed", "switchNotFound", "refreshFailed", "bindHint",
    "noAccounts", "openSettings",
  ];
  for (const key of required) {
    assert.equal(typeof en[key], "string", `en ${key}`);
    assert.equal(typeof zh[key], "string", `zh ${key}`);
    assert.ok(en[key].length > 0, `en ${key} empty`);
    assert.ok(zh[key].length > 0, `zh ${key} empty`);
  }
});

test("placeholder names match between locales", () => {
  for (const key of Object.keys(en)) {
    const placeholders = (text) => (text.match(/\{\{[a-zA-Z0-9_]+\}\}/g) || []).sort();
    assert.deepEqual(placeholders(varOf(zh, key)), placeholders(varOf(en, key)), key);
  }
  function varOf(catalog, key) {
    return catalog[key];
  }
});
