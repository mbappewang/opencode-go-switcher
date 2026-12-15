import test from "node:test"
import assert from "node:assert/strict"
import { createService, SwitchError } from "./service.ts"

const usageBody = (monthly = 20) => ({ usage: {
  rolling: { status: "ok", percent: 5, resetsAt: "2026-12-16T18:00:00.000Z" },
  weekly: { status: "ok", percent: 10, resetsAt: "2026-12-22T00:00:00.000Z" },
  monthly: { status: "ok", percent: monthly, resetsAt: "2027-01-15T00:00:00.000Z" },
} })
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

function setup(opts: { accounts?: unknown[]; fetchImpl?: typeof fetch; now?: () => number } = {}) {
  const calls: string[] = []
  let activeID = "cred_b"
  const integration = {
    async get() { return { data: { connections: [
      { type: "credential", id: "cred_a", label: "大号", method: "oauth" },
      { type: "credential", id: "cred_b", label: "小号", method: "oauth" },
      { type: "credential", id: "cred_c", label: "失效", method: "oauth" },
    ] } } },
    connection: {
      async active() { return activeID ? { type: "credential", id: activeID, label: activeID === "cred_a" ? "大号" : "小号" } : undefined },
      async resolve(conn: unknown) {
        const id = (conn as { id: string }).id
        if (id === "cred_c") throw new Error("resolve failed")
        return { type: "oauth", access: `tok_${id}`, metadata: { email: `${id}@example.com`, orgName: id === "cred_a" ? "大号" : "小号", orgID: `org_${id}` } }
      },
    },
  }
  const credential = { async activate(input: { credentialID: string }) { calls.push(`activate:${input.credentialID}`); activeID = input.credentialID } }
  let clock = 1000
  const emitted: Array<{ reason: string }> = []
  const fetchImpl = opts.fetchImpl ?? (async (url: string) => {
    calls.push(`fetch:${url}`)
    return json(200, usageBody())
  })
  const service = createService({ integration: integration as never, credential: credential as never, fetchImpl: fetchImpl as typeof fetch, now: opts.now ?? (() => clock) })
  service.setEmit((reason) => { emitted.push({ reason }) })
  return { service, calls, emitted, advance: (ms: number) => { clock += ms }, integration, credential }
}

test("status returns accounts with active id, quota, unavailable without token and no secrets", async () => {
  const { service } = setup()
  const state = await service.status()
  assert.equal(state.activeCredentialID, "cred_b")
  assert.equal(state.accounts.length, 3)
  assert.equal(JSON.stringify(state).includes("tok_"), false)
  assert.deepEqual(state.accounts[0], {
    id: "cred_a", label: "大号", email: "cred_a@example.com", orgName: "大号", active: false, credential: "ok",
    usage: { status: "ok", limited: false, windows: usageBody().usage, fetchedAt: 1000, stale: false },
  })
  assert.equal(state.accounts[1].active, true)
  assert.deepEqual(state.accounts[2], { id: "cred_c", label: "失效", email: "", orgName: "", active: false, credential: "unavailable" })
})

test("status caches usage for ttl and force refetches", async () => {
  let fetches = 0
  const { service, advance } = setup({ fetchImpl: (async () => { fetches++; return json(200, usageBody()) }) as typeof fetch })
  await service.status()
  await service.status()
  assert.equal(fetches, 2)
  advance(60001)
  await service.status()
  assert.equal(fetches, 4)
  await service.status({ force: true })
  assert.equal(fetches, 6)
})

test("rate-limited, needs_login, no_subscription and stale error mapping", async () => {
  let mode: "limited" | "401" | "403" | "500" = "limited"
  const { service } = setup({ fetchImpl: (async () => {
    if (mode === "limited") return json(200, usageBody(100))
    if (mode === "401") return json(401, { error: "unauthorized" })
    if (mode === "403") return json(403, { error: { type: "EntitlementError" } })
    return json(500, {})
  }) as typeof fetch })
  let state = await service.status()
  assert.equal(state.accounts[0].usage?.status, "rate_limited")
  assert.equal(state.accounts[0].usage?.limited, true)
  mode = "401"
  state = await service.status({ force: true })
  assert.equal(state.accounts[1].credential, "needs_login")
  assert.equal(state.accounts[1].usage?.status, "needs_login")
  assert.equal(state.accounts[1].usage?.windows, undefined)
  mode = "403"
  state = await service.status({ force: true })
  assert.equal(state.accounts[0].usage?.status, "no_subscription")
  assert.equal(state.accounts[0].credential, "ok")
  mode = "limited"
  await service.status({ force: true })
  mode = "500"
  state = await service.status({ force: true })
  assert.equal(state.accounts[0].usage?.status, "rate_limited")
  assert.equal(state.accounts[0].usage?.stale, true)
})

test("switchAccount activates existing credential, clears target cache, emits switched", async () => {
  const { service, calls, emitted } = setup()
  await service.status()
  const state = await service.switchAccount("cred_a")
  assert.ok(calls.includes("activate:cred_a"))
  assert.equal(emitted.at(-1)?.reason, "switched")
  assert.equal(state.activeCredentialID, "cred_a")
  assert.equal(state.accounts.find((a) => a.id === "cred_a")?.active, true)
  await assert.rejects(() => service.switchAccount("missing"), (e: unknown) => e instanceof SwitchError && e.code === "not_found" && e.credentialID === "missing")
  const failing = setup()
  failing.credential.activate = async () => { throw new Error("nope") }
  await assert.rejects(() => failing.service.switchAccount("cred_a"), (e: unknown) => e instanceof SwitchError && e.code === "switch_failed")
})

test("refresh clears selected cache and emits usage; handleEvent filters and invalidates", async () => {
  let fetches = 0
  const { service, emitted } = setup({ fetchImpl: (async () => { fetches++; return json(200, usageBody()) }) as typeof fetch })
  await service.status()
  assert.equal(fetches, 2)
  await service.refresh({ credentialID: "cred_a" })
  assert.equal(fetches, 3)
  assert.equal(emitted.at(-1)?.reason, "usage")
  assert.equal(await service.handleEvent({ type: "credential.updated", data: { integrationID: "opencode" } }), true)
  assert.equal(emitted.at(-1)?.reason, "credentials")
  assert.equal(await service.handleEvent({ type: "credential.updated", data: { integrationID: "github" } }), false)
  assert.equal(await service.handleEvent({ type: "credential.switched", data: { integrationID: "opencode", credentialID: "cred_a" } }), true)
  assert.equal(emitted.at(-1)?.reason, "switched")
  assert.equal(await service.handleEvent({ type: "session.idle" }), false)
  assert.equal(await service.handleEvent({ type: "config.updated", data: {} }), false)
})

test("concurrent status dedupes in-flight usage fetch per credential", async () => {
  let fetches = 0
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  const { service } = setup({ fetchImpl: (async () => { fetches++; await gate; return json(200, usageBody()) }) as typeof fetch })
  const a = service.status()
  const b = service.status()
  release()
  await Promise.all([a, b])
  assert.equal(fetches, 2)
})

test("refresh forces fresh data even while an older poll is in flight and old response cannot overwrite cache", async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  let calls = 0
  const fetchImpl = (async () => {
    calls += 1
    if (calls === 1) {
      await gate
      return json(200, usageBody(10))
    }
    return json(200, usageBody(55))
  }) as typeof fetch
  const { service } = setup({ fetchImpl })
  const poll = service.status()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const refreshed = await service.refresh({ credentialID: "cred_a" })
  assert.equal(refreshed.accounts.find((a) => a.id === "cred_a")?.usage?.windows?.monthly.percent, 55)
  release()
  await poll
  const final = await service.status()
  assert.equal(final.accounts.find((a) => a.id === "cred_a")?.usage?.windows?.monthly.percent, 55)
})

test("switchAccount serializes concurrent switches", async () => {
  const { service, calls, emitted } = setup()
  const first = service.switchAccount("cred_a")
  const second = service.switchAccount("cred_b")
  const [a, b] = await Promise.all([first, second])
  assert.equal(a.activeCredentialID, "cred_a")
  assert.equal(b.activeCredentialID, "cred_b")
  assert.equal(calls.filter((c) => c.startsWith("activate:")).length, 2)
  assert.equal(emitted.length, 2)
})

test("switchAccount emits switched right after activation even if post-switch listing fails", async () => {
  const calls: string[] = []
  let getCalls = 0
  let activeID = "cred_b"
  const integration = {
    async get() {
      getCalls += 1
      if (getCalls >= 2) throw new Error("listing failed after activation")
      return { data: { connections: [
        { type: "credential", id: "cred_a", label: "大号", method: "oauth" },
        { type: "credential", id: "cred_b", label: "小号", method: "oauth" },
      ] } }
    },
    connection: {
      async active() { return { type: "credential", id: activeID } },
      async resolve(conn: unknown) {
        const id = (conn as { id: string }).id
        return { type: "oauth", access: `tok_${id}`, metadata: { email: `${id}@example.com` } }
      },
    },
  }
  const credential = { async activate(input: { credentialID: string }) { calls.push(`activate:${input.credentialID}`); activeID = input.credentialID } }
  const service = createService({ integration: integration as never, credential: credential as never, fetchImpl: (async () => json(200, usageBody())) as typeof fetch, now: () => 1000 })
  const emitted: string[] = []
  service.setEmit((reason) => { emitted.push(reason) })
  const state = await service.switchAccount("cred_a")
  assert.equal(calls.includes("activate:cred_a"), true)
  assert.equal(emitted.at(-1), "switched")
  assert.equal(state.activeCredentialID, "cred_a")
})
