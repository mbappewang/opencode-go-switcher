import { activateCredential, listAccounts, type CredentialLike, type IntegrationLike, type ResolvedAccount } from "./accounts.ts"
import { fetchGoUsage, usageLimited, type UsageState } from "./usage.ts"

export type CredentialState = "ok" | "needs_login" | "unavailable"

export interface AccountState {
  id: string
  label: string
  email: string
  orgName: string
  active: boolean
  credential: CredentialState
  usage?: UsageState
}

export interface SwitcherState {
  activeCredentialID: string
  accounts: AccountState[]
}

export class SwitchError extends Error {
  readonly code: "not_found" | "switch_failed"
  readonly credentialID: string

  constructor(code: "not_found" | "switch_failed", credentialID: string, message?: string) {
    super(message ?? code)
    this.name = "SwitchError"
    this.code = code
    this.credentialID = credentialID
  }
}

export interface ServiceDeps {
  integration: IntegrationLike
  credential: CredentialLike
  fetchImpl?: typeof fetch
  now?: () => number
  ttlMs?: number
}

type Emit = (reason: string) => Promise<void> | void

const RELEVANT_EVENTS = new Set([
  "credential.updated",
  "credential.switched",
  "integration.updated",
  "config.updated",
])

export function createService(deps: ServiceDeps) {
  const ttlMs = deps.ttlMs ?? 60000
  const now = deps.now ?? (() => Date.now())
  const fetchImpl = deps.fetchImpl ?? fetch
  const cache = new Map<string, { at: number; result: UsageState }>()
  const inflight = new Map<string, Promise<UsageState>>()
  let emit: Emit = () => {}

  async function notify(reason: string): Promise<void> {
    try {
      await emit(reason)
    } catch {}
  }

  async function loadUsage(account: ResolvedAccount, force: boolean): Promise<UsageState> {
    const cached = cache.get(account.id)
    if (!force && cached && now() - cached.at < ttlMs) return cached.result
    const pending = inflight.get(account.id)
    if (pending) return pending
    const request = (async (): Promise<UsageState> => {
      const result = await fetchGoUsage({
        token: account.token,
        orgID: account.orgID || undefined,
        fetchImpl,
      })
      if (result.ok) {
        const limited = usageLimited(result.windows)
        const state: UsageState = {
          status: limited ? "rate_limited" : "ok",
          limited,
          windows: result.windows,
          fetchedAt: now(),
          stale: false,
        }
        cache.set(account.id, { at: now(), result: state })
        return state
      }
      if (result.kind === "unauthorized") {
        const state: UsageState = { status: "needs_login", limited: false, fetchedAt: now(), stale: false }
        cache.set(account.id, { at: now(), result: state })
        return state
      }
      if (result.kind === "no_subscription") {
        const state: UsageState = { status: "no_subscription", limited: false, fetchedAt: now(), stale: false }
        cache.set(account.id, { at: now(), result: state })
        return state
      }
      if (cached?.result.windows) return { ...cached.result, stale: true }
      return { status: "error", limited: false, stale: false }
    })()
    inflight.set(account.id, request)
    try {
      return await request
    } finally {
      if (inflight.get(account.id) === request) inflight.delete(account.id)
    }
  }

  async function status(input: { force?: boolean } = {}): Promise<SwitcherState> {
    const force = input.force === true
    const accounts = await listAccounts(deps.integration)
    const states = await Promise.all(accounts.map(async (account): Promise<AccountState> => {
      const base = {
        id: account.id,
        label: account.label,
        email: account.email,
        orgName: account.orgName,
        active: account.active,
      }
      if (!account.token) return { ...base, credential: "unavailable" }
      const usage = await loadUsage(account, force)
      const credential: CredentialState = usage.status === "needs_login" ? "needs_login" : "ok"
      return { ...base, credential, usage }
    }))
    const active = states.find((item) => item.active)
    return { activeCredentialID: active?.id ?? "", accounts: states }
  }

  async function switchAccount(credentialID: string): Promise<SwitcherState> {
    const accounts = await listAccounts(deps.integration)
    const account = accounts.find((item) => item.id === credentialID)
    if (!account) throw new SwitchError("not_found", credentialID, "Credential not found")
    try {
      await activateCredential(deps.credential, credentialID)
    } catch {
      throw new SwitchError("switch_failed", credentialID, "Could not activate credential")
    }
    cache.delete(credentialID)
    await notify("switched")
    return status()
  }

  async function refresh(input: { credentialID?: string } = {}): Promise<SwitcherState> {
    if (input.credentialID) cache.delete(input.credentialID)
    else cache.clear()
    await notify("usage")
    return status()
  }

  async function handleEvent(event: unknown): Promise<boolean> {
    if (!event || typeof event !== "object") return false
    const { type, data } = event as { type?: unknown; data?: unknown }
    if (typeof type !== "string" || !RELEVANT_EVENTS.has(type)) return false
    let integrationID: unknown
    if (data && typeof data === "object") {
      const record = data as Record<string, unknown>
      integrationID = record.integrationID ?? record.integrationId ?? record.id
    }
    if (typeof integrationID === "string" && integrationID !== "" && integrationID !== "opencode") return false
    cache.clear()
    await notify(type === "credential.switched" ? "switched" : "credentials")
    return true
  }

  function setEmit(fn: Emit): void {
    emit = fn ?? (() => {})
  }

  function dispose(): void {
    cache.clear()
    inflight.clear()
    emit = () => {}
  }

  return { status, switchAccount, refresh, handleEvent, setEmit, dispose }
}

export type Service = ReturnType<typeof createService>
