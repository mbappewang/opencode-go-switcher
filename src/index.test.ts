import test from "node:test"
import assert from "node:assert/strict"
import index from "./index.ts"

function fakeCtx() {
  const emitted: Array<{ name: string; data: unknown }> = []
  const handlers: Record<string, (input: unknown, call: { error: (type: string, message: string, data: unknown) => unknown }) => Promise<unknown>> = {}
  const events: unknown[] = []
  let subscribeSignal: AbortSignal | undefined
  const ctx = {
    integration: {
      async get() { return { data: { connections: [{ type: "credential", id: "cred_a", label: "大号", method: "oauth" }] } } },
      connection: {
        async active() { return { type: "credential", id: "cred_a", label: "大号" } },
        async resolve() { return { type: "oauth", access: "tok", metadata: { email: "a@example.com", orgName: "大号", orgID: "org_a" } } },
      },
    },
    credential: { async activate() {} },
    rpc: {
      async register(_contract: unknown, impl: typeof handlers) {
        Object.assign(handlers, impl)
        return {
          events: { async emit(name: string, data: unknown) { emitted.push({ name, data }) } },
          dispose: async () => {},
        }
      },
    },
    event: {
      async *subscribe(opts: { types: string[]; signal: AbortSignal }) {
        subscribeSignal = opts.signal
        for (const ev of events) yield ev
      },
    },
  }
  return { ctx, emitted, handlers, events, signal: () => subscribeSignal }
}

test("setup registers RPC methods, emits changed on switch, and cleans up subscription", async () => {
  const f = fakeCtx()
  const cleanup = await index.setup(f.ctx as never)
  assert.equal(typeof cleanup, "function")
  assert.ok(f.handlers.status && f.handlers.switchAccount && f.handlers.refresh)
  const call = { error: (type: string, message: string, data: unknown) => ({ type, message, data }) }
  const state = await f.handlers.status({}, call) as { accounts: unknown[] }
  assert.equal(state.accounts.length, 1)
  assert.equal(JSON.stringify(state).includes("tok"), false)
  const switched = await f.handlers.switchAccount({ credentialID: "cred_a" }, call)
  assert.ok("state" in (switched as object))
  assert.equal(f.emitted.at(-1)?.name, "changed")
  assert.deepEqual(f.emitted.at(-1)?.data, { reason: "switched" })
  const missing = await f.handlers.switchAccount({ credentialID: "cred_x" }, call) as { type: string }
  assert.equal(missing.type, "not_found")
  assert.equal(typeof f.signal()?.aborted, "boolean")
  await cleanup?.()
  assert.equal(f.signal()?.aborted, true)
  await cleanup?.()
})

test("setup disposes service when event cleanup runs (no unhandled rejection)", async () => {
  const f = fakeCtx()
  const cleanup = await index.setup(f.ctx as never)
  await assert.doesNotReject(async () => { await cleanup?.() })
})
