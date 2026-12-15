import test from "node:test"
import assert from "node:assert/strict"
import { formatResetShort, formatResetFull, rangePercent, windowTone } from "./format.ts"

test("formatResetShort prints HH:mm for the same local day and M/D HH:mm otherwise", () => {
  const now = new Date(2026, 11, 16, 12, 0, 0)
  assert.equal(formatResetShort(new Date(2026, 11, 16, 18, 37).toISOString(), now), "18:37")
  assert.equal(formatResetShort(new Date(2026, 11, 16, 0, 5).toISOString(), now), "00:05")
  assert.equal(formatResetShort(new Date(2026, 11, 21, 8, 5).toISOString(), now), "12/21 08:05")
  assert.equal(formatResetShort(new Date(2027, 0, 5, 8, 5).toISOString(), now), "1/5 08:05")
  assert.equal(formatResetShort("not-a-date", now), "—")
})

test("formatResetFull handles valid and invalid input", () => {
  const date = new Date(2026, 11, 16, 18, 37)
  assert.equal(formatResetFull(date.toISOString(), "en-US"), date.toLocaleString("en-US"))
  assert.equal(formatResetFull("not-a-date"), "not-a-date")
  assert.equal(typeof formatResetFull(date.toISOString(), "not a valid locale !!"), "string")
})

test("rangePercent clamps to 0..100 and rejects non-finite values", () => {
  assert.equal(rangePercent(-5), 0)
  assert.equal(rangePercent(150), 100)
  assert.equal(rangePercent(42.5), 42.5)
  assert.equal(rangePercent(Number.NaN), 0)
})

test("windowTone maps limits and thresholds", () => {
  assert.equal(windowTone({ status: "rate-limited", percent: 10 }), "danger")
  assert.equal(windowTone({ status: "rate_limited", percent: 10 }), "danger")
  assert.equal(windowTone({ status: "limited", percent: 10 }), "danger")
  assert.equal(windowTone({ status: "ok", percent: 100 }), "danger")
  assert.equal(windowTone({ status: "ok", percent: 80 }), "warning")
  assert.equal(windowTone({ status: "ok", percent: 79 }), "success")
  assert.equal(windowTone({ status: "ok", percent: 0 }), "success")
})
