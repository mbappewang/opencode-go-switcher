export type WindowKey = "rolling" | "weekly" | "monthly"

export interface UsageWindow {
  status: string
  percent: number
  resetsAt: string
}

export interface UsageWindows {
  rolling: UsageWindow
  weekly: UsageWindow
  monthly: UsageWindow
}

export type UsageStatus = "ok" | "rate_limited" | "needs_login" | "no_subscription" | "error"

export interface UsageState {
  status: UsageStatus
  limited: boolean
  windows?: UsageWindows
  fetchedAt?: number
  stale: boolean
}

export interface UsageFetchOk {
  ok: true
  windows: UsageWindows
}

export interface UsageFetchErr {
  ok: false
  kind: "unauthorized" | "no_subscription" | "error"
}

const WINDOWS: WindowKey[] = ["rolling", "weekly", "monthly"]
const ENDPOINT = "https://opencode.ai/inference/go/v1/usage"
const USER_AGENT = "opencode-go-switcher"

export function normalizeUsage(payload: unknown): UsageWindows {
  const usage = payload && typeof payload === "object" ? (payload as { usage?: unknown }).usage : undefined
  if (!usage || typeof usage !== "object") throw new TypeError("usage payload is missing usage")
  const source = usage as Record<string, unknown>
  const normalized = {} as UsageWindows
  for (const key of WINDOWS) {
    const window = source[key]
    if (!window || typeof window !== "object") throw new TypeError(`usage window ${key} is invalid`)
    const item = window as Record<string, unknown>
    if (
      typeof item.status !== "string"
      || typeof item.percent !== "number"
      || !Number.isFinite(item.percent)
      || typeof item.resetsAt !== "string"
    ) {
      throw new TypeError(`usage window ${key} is invalid`)
    }
    normalized[key] = { status: item.status, percent: item.percent, resetsAt: item.resetsAt }
  }
  return normalized
}

export function usageLimited(windows: UsageWindows): boolean {
  return WINDOWS.some((key) => {
    const status = windows[key].status.toLowerCase()
    return status === "rate-limited" || status === "rate_limited" || status === "limited" || windows[key].percent >= 100
  })
}

function cancelBody(response: Response): void {
  try {
    const cancel = response.body?.cancel?.()
    if (cancel && typeof cancel.catch === "function") cancel.catch(() => {})
  } catch {}
}

export async function fetchGoUsage(input: {
  token: string
  orgID?: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}): Promise<UsageFetchOk | UsageFetchErr> {
  const fetchImpl = input.fetchImpl ?? fetch
  const headers: Record<string, string> = {
    authorization: `Bearer ${input.token}`,
    accept: "application/json",
    "user-agent": USER_AGENT,
  }
  if (input.orgID) headers["x-opencode-org-id"] = input.orgID
  const timeout = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(8000)
    : undefined
  const signal = input.signal && timeout && typeof AbortSignal.any === "function"
    ? AbortSignal.any([input.signal, timeout])
    : (input.signal ?? timeout)
  let response: Response
  try {
    response = await fetchImpl(ENDPOINT, { method: "GET", headers, signal })
  } catch {
    return { ok: false, kind: "error" }
  }
  if (response.status === 401) { cancelBody(response); return { ok: false, kind: "unauthorized" } }
  if (response.status === 403) { cancelBody(response); return { ok: false, kind: "no_subscription" } }
  if (!response.ok) { cancelBody(response); return { ok: false, kind: "error" } }
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    return { ok: false, kind: "error" }
  }
  try {
    return { ok: true, windows: normalizeUsage(payload) }
  } catch {
    return { ok: false, kind: "error" }
  }
}
