const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// gui/*.js is CommonJS for Psychoscript while package.json is an ES module package, so load it as a CJS module.
function loadCommonJs(file) {
  const code = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const module = { exports: {} };
  new Function("module", "exports", "require", code)(module, module.exports, require);
  return module.exports;
}

const format = loadCommonJs("gui/format.js");

test("rangePercent clamps to 0..100 and rejects non-finite values", () => {
  assert.equal(format.rangePercent(-5), 0);
  assert.equal(format.rangePercent(150), 100);
  assert.equal(format.rangePercent(42.5), 42.5);
  assert.equal(format.rangePercent(Number.NaN), 0);
  assert.equal(format.rangePercent(Infinity), 0);
});

test("windowTone maps limits and thresholds", () => {
  assert.equal(format.windowTone({ status: "rate-limited", percent: 10 }), "danger");
  assert.equal(format.windowTone({ status: "rate_limited", percent: 10 }), "danger");
  assert.equal(format.windowTone({ status: "limited", percent: 10 }), "danger");
  assert.equal(format.windowTone({ status: "ok", percent: 100 }), "danger");
  assert.equal(format.windowTone({ status: "ok", percent: 80 }), "warning");
  assert.equal(format.windowTone({ status: "ok", percent: 79 }), "success");
  assert.equal(format.windowTone({ status: "ok", percent: 0 }), "success");
});

test("parseTime parses ISO strings and passes numbers through", () => {
  assert.equal(format.parseTime(1234), 1234);
  assert.equal(format.parseTime("2026-12-16T18:37:00.000Z"), Date.UTC(2026, 11, 16, 18, 37));
  assert.ok(Number.isNaN(format.parseTime("not-a-date")));
  assert.ok(Number.isNaN(format.parseTime(null)));
});

test("sameLocalDay compares local calendar days using UTC offsets", () => {
  const noon = Date.UTC(2026, 11, 16, 12, 0);
  const sameEvening = Date.UTC(2026, 11, 16, 18, 37);
  const nextMorning = Date.UTC(2026, 11, 17, 0, 5);
  assert.equal(format.sameLocalDay(sameEvening, noon, 0, 0), true);
  assert.equal(format.sameLocalDay(nextMorning, noon, 0, 0), false);
  // 23:30 UTC + 8h is already the next local day.
  assert.equal(format.sameLocalDay(Date.UTC(2026, 11, 16, 23, 30), noon, 28800, 28800), false);
});

test("formatResetShort prints time for the same local day and monthDay + time otherwise", () => {
  const now = Date.UTC(2026, 11, 16, 12, 0);
  assert.equal(format.formatResetShort(Date.UTC(2026, 11, 16, 18, 37), now, 0, 0, "18:37", "12/16"), "18:37");
  assert.equal(format.formatResetShort(Date.UTC(2026, 11, 16, 0, 5), now, 0, 0, "00:05", "12/16"), "00:05");
  assert.equal(format.formatResetShort(Date.UTC(2026, 11, 21, 8, 5), now, 0, 0, "08:05", "12/21"), "12/21 08:05");
  assert.equal(format.formatResetShort(Date.UTC(2027, 0, 5, 8, 5), now, 0, 0, "08:05", "1/5"), "1/5 08:05");
  assert.equal(format.formatResetShort(Number.NaN, now, 0, 0, "08:05", "1/5"), "—");
  // Local tools: 23:30 UTC with +8h offset is 07:30 the next local day.
  assert.equal(format.formatResetShort(Date.UTC(2026, 11, 16, 23, 30), now, 28800, 28800, "07:30", "12/17"), "12/17 07:30");
});
