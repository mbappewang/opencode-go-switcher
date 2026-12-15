export function formatResetShort(iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "—"
  const hours = String(date.getHours()).padStart(2, "0")
  const minutes = String(date.getMinutes()).padStart(2, "0")
  const time = `${hours}:${minutes}`
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate()
  return sameDay ? time : `${date.getMonth() + 1}/${date.getDate()} ${time}`
}

export function formatResetFull(iso: string, locale?: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  try {
    return date.toLocaleString(locale)
  } catch {
    try {
      return date.toLocaleString()
    } catch {
      return iso
    }
  }
}

export function rangePercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, value))
}

export type WindowTone = "success" | "warning" | "danger"

export function windowTone(window: { status: string; percent: number }): WindowTone {
  const status = window.status.toLowerCase()
  if (status === "rate-limited" || status === "rate_limited" || status === "limited" || window.percent >= 100) return "danger"
  if (window.percent >= 80) return "warning"
  return "success"
}
