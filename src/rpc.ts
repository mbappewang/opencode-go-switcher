import { Rpc } from "@opencode/plugin/rpc"

const windowSchema = {
  type: "object",
  properties: {
    status: { type: "string" },
    percent: { type: "number" },
    resetsAt: { type: "string" },
  },
  required: ["status", "percent", "resetsAt"],
  additionalProperties: false,
} as const

const windowsSchema = {
  type: "object",
  properties: {
    rolling: windowSchema,
    weekly: windowSchema,
    monthly: windowSchema,
  },
  required: ["rolling", "weekly", "monthly"],
  additionalProperties: false,
} as const

const usageSchema = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["ok", "rate_limited", "needs_login", "no_subscription", "error"] },
    limited: { type: "boolean" },
    windows: windowsSchema,
    fetchedAt: { type: "number" },
    stale: { type: "boolean" },
  },
  required: ["status", "limited", "stale"],
  additionalProperties: false,
} as const

const accountSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    email: { type: "string" },
    orgName: { type: "string" },
    active: { type: "boolean" },
    credential: { type: "string", enum: ["ok", "needs_login", "unavailable"] },
    usage: usageSchema,
  },
  required: ["id", "label", "email", "orgName", "active", "credential"],
  additionalProperties: false,
} as const

const stateSchema = {
  type: "object",
  properties: {
    activeCredentialID: { type: "string" },
    accounts: { type: "array", items: accountSchema },
  },
  required: ["activeCredentialID", "accounts"],
  additionalProperties: false,
} as const

export const Switcher = Rpc.define({
  id: "opencode-go-switcher",
  methods: {
    status: {
      input: {
        type: "object",
        properties: { force: { type: "boolean" } },
        additionalProperties: false,
      } as const,
      output: stateSchema,
    },
    switchAccount: {
      input: {
        type: "object",
        properties: { credentialID: { type: "string" } },
        required: ["credentialID"],
        additionalProperties: false,
      } as const,
      output: {
        type: "object",
        properties: { state: stateSchema },
        required: ["state"],
        additionalProperties: false,
      } as const,
      errors: {
        not_found: {
          type: "object",
          properties: { credentialID: { type: "string" } },
          required: ["credentialID"],
          additionalProperties: false,
        },
        switch_failed: {
          type: "object",
          properties: { credentialID: { type: "string" } },
          required: ["credentialID"],
          additionalProperties: false,
        },
      } as const,
    },
    refresh: {
      input: {
        type: "object",
        properties: { credentialID: { type: "string" } },
        additionalProperties: false,
      } as const,
      output: {
        type: "object",
        properties: { state: stateSchema },
        required: ["state"],
        additionalProperties: false,
      } as const,
    },
  },
  events: {
    changed: {
      schema: {
        type: "object",
        properties: { reason: { type: "string" } },
        required: ["reason"],
        additionalProperties: false,
      } as const,
    },
  },
})
