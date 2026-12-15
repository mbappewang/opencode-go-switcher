export const INTEGRATION_ID = "opencode"

export interface ConnectionLike {
  type?: unknown
  id?: unknown
  label?: unknown
  method?: unknown
  status?: unknown
}

export interface IntegrationLike {
  get?(input: { integrationID: string }): Promise<unknown>
  connection?: {
    active?(integrationID: string): Promise<unknown>
    resolve?(connection: unknown): Promise<unknown>
  }
}

export interface CredentialLike {
  activate?(input: { credentialID: string }): Promise<unknown>
}

export interface ResolvedAccount {
  id: string
  label: string
  email: string
  orgName: string
  orgID: string
  token: string
  active: boolean
  needsAuth: boolean
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

export function extractConnections(integrationResponse: unknown): ConnectionLike[] {
  if (Array.isArray(integrationResponse)) return integrationResponse as ConnectionLike[]
  if (!integrationResponse || typeof integrationResponse !== "object") return []
  const object = integrationResponse as { data?: { connections?: unknown }; connections?: unknown }
  const list = object.data?.connections ?? object.connections
  return Array.isArray(list) ? (list as ConnectionLike[]) : []
}

export function extractCredentialValue(value: unknown): { token: string; email: string; orgName: string; orgID: string } | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  let rawToken: unknown
  if (record.type === "oauth") rawToken = record.access
  else if (record.type === "key" || record.type === "api" || record.type === undefined) rawToken = record.key ?? record.access ?? record.token
  else rawToken = record.access ?? record.key
  const token = text(rawToken)
  if (!token) return undefined
  const metadata = record.metadata && typeof record.metadata === "object"
    ? (record.metadata as Record<string, unknown>)
    : {}
  return {
    token,
    email: text(metadata.email),
    orgName: text(metadata.orgName ?? metadata.org),
    orgID: text(metadata.orgID),
  }
}

export async function listAccounts(integration: IntegrationLike): Promise<ResolvedAccount[]> {
  const response: unknown = await integration.get?.({ integrationID: INTEGRATION_ID })
  const connections = extractConnections(response).filter(
    (connection): connection is ConnectionLike & { type: "credential"; id: string } =>
      Boolean(connection)
      && connection.type === "credential"
      && typeof connection.id === "string"
      && connection.id.length > 0,
  )
  let activeID = ""
  try {
    const active = await integration.connection?.active?.(INTEGRATION_ID)
    if (active && typeof active === "object") {
      const connection = active as ConnectionLike
      if (connection.type === "credential" && typeof connection.id === "string") activeID = connection.id
    }
  } catch {}
  const accounts: ResolvedAccount[] = []
  for (const connection of connections) {
    let resolved: ReturnType<typeof extractCredentialValue>
    try {
      resolved = extractCredentialValue(await integration.connection?.resolve?.(connection))
    } catch {
      resolved = undefined
    }
    const id = connection.id
    const email = resolved?.email ?? ""
    const label = text(connection.label) || email || "Account"
    const status = connection.status && typeof connection.status === "object"
      ? (connection.status as { status?: unknown }).status
      : undefined
    accounts.push({
      id,
      label,
      email,
      orgName: resolved?.orgName ?? "",
      orgID: resolved?.orgID ?? "",
      token: resolved?.token ?? "",
      active: id === activeID,
      needsAuth: status === "needs_auth",
    })
  }
  return accounts
}

export async function activateCredential(credential: CredentialLike, credentialID: string): Promise<void> {
  if (!credential || typeof credential.activate !== "function") {
    throw new Error("Credential activation is unavailable")
  }
  await credential.activate({ credentialID })
}
