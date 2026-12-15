import test from "node:test"
import assert from "node:assert/strict"
import { normalizeUsage, usageLimited, fetchGoUsage } from "./usage.ts"

const payload = { usage: {
  rolling: { status: "ok", percent: 30, resetsAt: "2026-12-16T18:00:00.000Z" },
  weekly: { status: "ok", percent: 50, resetsAt: "2026-12-22T00:00:00.000Z" },
  monthly: { status: "ok", percent: 20, resetsAt: "2027-01-15T00:00:00.000Z" },
} }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

test("normalizeUsage keeps the three windows and rejects bad payloads", () => {
  assert.deepEqual(normalizeUsage(payload), payload.usage)
  assert.throws(() => normalizeUsage({ usage: { rolling: { status: "ok" } } }), TypeError)
  assert.throws(() => normalizeUsage(null), TypeError)
})

test("usageLimited detects rate-limited or 100 percent", () => {
  assert.equal(usageLimited(payload.usage), false)
  assert.equal(usageLimited({ ...payload.usage, weekly: { ...payload.usage.weekly, status: "rate-limited" } }), true)
  assert.equal(usageLimited({ ...payload.usage, monthly: { ...payload.usage.monthly, percent: 100 } }), true)
  assert.equal(usageLimited({ ...payload.usage, weekly: { ...payload.usage.weekly, status: "rate_limited" } }), true)
  assert.equal(usageLimited({ ...payload.usage, weekly: { ...payload.usage.weekly, status: "limited" } }), true)
})

test("fetchGoUsage sends bearer/org headers and returns normalized windows", async () => {
  let seen: { url: string; init: RequestInit } | undefined
  const res = await fetchGoUsage({ token: "tok_test", orgID: "org_a", fetchImpl: (async (url: string, init: RequestInit) => { seen = { url, init }; return json(200, payload) }) as typeof fetch })
  assert.equal(seen?.url, "https://opencode.ai/inference/go/v1/usage")
  const headers = seen?.init.headers as Record<string, string>
  assert.equal(headers.authorization, "Bearer tok_test")
  assert.equal(headers["x-opencode-org-id"], "org_a")
  assert.deepEqual(res, { ok: true, windows: payload.usage })
})

test("fetchGoUsage omits org header without orgID and maps 401/403/500/network", async () => {
  let headers: Record<string, string> | undefined
  await fetchGoUsage({ token: "t", fetchImpl: (async (_u: string, init: RequestInit) => { headers = init.headers as Record<string, string>; return json(200, payload) }) as typeof fetch })
  assert.equal(headers?.["x-opencode-org-id"], undefined)
  assert.deepEqual(await fetchGoUsage({ token: "t", fetchImpl: (async () => json(401, { type: "error" })) as typeof fetch }), { ok: false, kind: "unauthorized" })
  assert.deepEqual(await fetchGoUsage({ token: "t", fetchImpl: (async () => json(403, { error: { type: "EntitlementError" } })) as typeof fetch }), { ok: false, kind: "no_subscription" })
  assert.deepEqual(await fetchGoUsage({ token: "t", fetchImpl: (async () => json(500, { secret: "tok_test" })) as typeof fetch }), { ok: false, kind: "error" })
  assert.deepEqual(await fetchGoUsage({ token: "t", fetchImpl: (async () => { throw new Error("offline") }) as typeof fetch }), { ok: false, kind: "error" })
})
