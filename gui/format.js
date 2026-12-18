// Pure presentation helpers shared by the Psychoscript window half and Node tests.

function rangePercent(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function windowTone(window) {
  const status = String((window && window.status) || "").toLowerCase();
  const percent = Number(window && window.percent);
  if (status === "rate-limited" || status === "rate_limited" || status === "limited" || percent >= 100) {
    return "danger";
  }
  if (percent >= 80) return "warning";
  return "success";
}

function parseTime(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Date.parse(value);
  return NaN;
}

function sameLocalDay(a, b, offsetA, offsetB) {
  const dayA = Math.floor((a + offsetA * 1000) / 86400000);
  const dayB = Math.floor((b + offsetB * 1000) / 86400000);
  return dayA === dayB;
}

function formatResetShort(resetMs, nowMs, offsetReset, offsetNow, timeText, monthDayText) {
  if (!Number.isFinite(resetMs)) return "—";
  if (sameLocalDay(resetMs, nowMs, offsetReset, offsetNow)) return timeText;
  return monthDayText + " " + timeText;
}

module.exports = { rangePercent, windowTone, parseTime, sameLocalDay, formatResetShort };
