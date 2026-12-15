import test from "node:test"
import assert from "node:assert/strict"
import { extractConnections, extractCredentialValue, listAccounts, activateCredential } from "./accounts.ts"

const connA = { type: "credential", id: "cred_a", label: "大号", method: "oauth" }
const connB = { type: "credential", id: "cred_b", label: "小号", method: "oauth" }

test("extractConnections handles wrapped, bare and array shapes", () => {
  assert.deepEqual(extractConnections({ data: { connections: [connA] } }), [connA])
  assert.deepEqual(extractConnections({ connections: [connA, connB] }), [connA, connB])
  assert.deepEqual(extractConnections([connA]), [connA])
  assert.deepEqual(extractConnections(null), [])
})

test("extractCredentialValue reads oauth and key values without leaking extras", () => {
  assert.deepEqual(
    extractCredentialValue({ type: "oauth", access: "tok_a", refresh: "r", metadata: { email: "a@example.com", orgName: "大号", orgID: "org_a" } }),
    { token: "tok_a", email: "a@example.com", orgName: "大号", orgID: "org_a" },
  )
  assert.deepEqual(extractCredentialValue({ type: "key", key: " oc_sk_x " }), { token: "oc_sk_x", email: "", orgName: "", orgID: "" })
  assert.equal(extractCredentialValue({ type: "oauth", access: "  " }), undefined)
  assert.equal(extractCredentialValue(null), undefined)
})

test("listAccounts resolves credentials, marks active id and tolerates resolve failure", async () => {
  const integration = {
    async get() { return { data: { connections: [connA, connB, { type: "env", name: "OPENCODE_API_KEY" }] } } },
    connection: {
      async active() { return { type: "credential", id: "cred_b", label: "小号" } },
      async resolve(conn: unknown) {
        const id = (conn as { id: string }).id
        if (id === "cred_a") return { type: "oauth", access: "tok_a", metadata: { email: "big@example.com", orgName: "大号", orgID: "org_big" } }
        throw new Error("resolve failed")
      },
    },
  }
  const accounts = await listAccounts(integration as never)
  assert.equal(accounts.length, 2)
  assert.deepEqual(accounts[0], { id: "cred_a", label: "大号", email: "big@example.com", orgName: "大号", orgID: "org_big", token: "tok_a", active: false })
  assert.deepEqual(accounts[1], { id: "cred_b", label: "小号", email: "", orgName: "", orgID: "", token: "", active: true })
})

test("listAccounts works when active lookup fails and activateCredential forwards id", async () => {
  const integration = {
    async get() { return { connections: [connA] } },
    connection: {
      async active() { throw new Error("unavailable") },
      async resolve() { return { type: "key", key: "tok_key" } },
    },
  }
  const accounts = await listAccounts(integration as never)
  assert.equal(accounts[0].active, false)
  assert.equal(accounts[0].token, "tok_key")
  const calls: unknown[] = []
  await activateCredential({ async activate(input) { calls.push(input) } }, "cred_a")
  assert.deepEqual(calls, [{ credentialID: "cred_a" }])
  await assert.rejects(() => activateCredential({}, "cred_a"))
})
