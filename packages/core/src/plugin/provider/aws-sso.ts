/**
 * Krnl's in-app AWS IAM Identity Center (SSO) sign-in: the OAuth device flow, token refresh, account and role
 * listing, and role credentials, as plain HTTPS calls to the SSO OIDC and portal APIs.
 *
 * Krnl keeps the SSO session in its own credential store and never writes `~/.aws/config` or `~/.aws/sso/cache`.
 */
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export const SCOPES = ["sso:account:access"]
export const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"

export const oidcURL = (region: string) => `https://oidc.${region}.amazonaws.com`
export const portalURL = (region: string) => `https://portal.sso.${region}.amazonaws.com`

export type Client = { clientId: string; clientSecret: string; clientSecretExpiresAt: number }
export type Device = {
  deviceCode: string
  userCode: string
  verificationUri: string
  verificationUriComplete?: string
  expiresIn: number
  interval: number
}
export type Token = { accessToken: string; expiresIn: number; refreshToken?: string }
export type Account = { accountId: string; accountName?: string; emailAddress?: string }
export type Role = { accountId: string; roleName: string }

export class SsoError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message)
    this.name = "SsoError"
  }
}

const json = async (response: Response) => {
  const text = await response.text()
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    return { message: text }
  }
}

/** The error code of a failed AWS JSON call: the OAuth `error` field, else the `x-amzn-errortype` header. */
const errorCode = (response: Response, body: Record<string, unknown>) => {
  if (typeof body.error === "string") return body.error
  const header = response.headers.get("x-amzn-errortype")?.split(":")[0]
  return header ?? (typeof body.__type === "string" ? body.__type.split("#").pop() : undefined)
}

const fail = (what: string, response: Response, body: Record<string, unknown>) => {
  const code = errorCode(response, body)
  const detail = body.error_description ?? body.message ?? body.Message
  return new SsoError(
    `${what} failed (${response.status}${code ? ` ${code}` : ""})${typeof detail === "string" ? `: ${detail}` : ""}`,
    code,
  )
}

export async function registerClient(fetch: Fetch, region: string, clientName = "krnl"): Promise<Client> {
  const response = await fetch(`${oidcURL(region)}/client/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientName, clientType: "public", scopes: SCOPES }),
  })
  const body = await json(response)
  if (!response.ok) throw fail("Registering Krnl with IAM Identity Center", response, body)
  return {
    clientId: String(body.clientId),
    clientSecret: String(body.clientSecret),
    clientSecretExpiresAt: Number(body.clientSecretExpiresAt),
  }
}

export async function startDeviceAuthorization(
  fetch: Fetch,
  region: string,
  client: Client,
  startUrl: string,
): Promise<Device> {
  const response = await fetch(`${oidcURL(region)}/device_authorization`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientId: client.clientId, clientSecret: client.clientSecret, startUrl }),
  })
  const body = await json(response)
  if (!response.ok) throw fail("Starting the AWS sign-in", response, body)
  return {
    deviceCode: String(body.deviceCode),
    userCode: String(body.userCode),
    verificationUri: String(body.verificationUri),
    verificationUriComplete: typeof body.verificationUriComplete === "string" ? body.verificationUriComplete : undefined,
    expiresIn: Number(body.expiresIn ?? 600),
    interval: Number(body.interval ?? 1),
  }
}

/** One token request. `pending` means the person has not approved the sign-in yet; `slow` asks for a longer wait. */
export async function createToken(
  fetch: Fetch,
  region: string,
  client: Client,
  deviceCode: string,
): Promise<{ type: "token"; token: Token } | { type: "pending" } | { type: "slow" }> {
  const response = await fetch(`${oidcURL(region)}/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      grantType: DEVICE_GRANT,
      deviceCode,
    }),
  })
  const body = await json(response)
  if (response.ok)
    return {
      type: "token",
      token: {
        accessToken: String(body.accessToken),
        expiresIn: Number(body.expiresIn ?? 3600),
        refreshToken: typeof body.refreshToken === "string" ? body.refreshToken : undefined,
      },
    }
  const code = errorCode(response, body)
  if (code === "authorization_pending" || code === "AuthorizationPendingException") return { type: "pending" }
  if (code === "slow_down" || code === "SlowDownException") return { type: "slow" }
  throw fail("Finishing the AWS sign-in", response, body)
}

/** Trades the refresh token for a new access token. A refused refresh means the SSO session is over. */
export async function refreshAccessToken(
  fetch: Fetch,
  region: string,
  client: Pick<Client, "clientId" | "clientSecret">,
  refreshToken: string,
): Promise<Token> {
  const response = await fetch(`${oidcURL(region)}/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      grantType: "refresh_token",
      refreshToken,
    }),
  })
  const body = await json(response)
  if (!response.ok) throw fail("Renewing the AWS sign-in", response, body)
  return {
    accessToken: String(body.accessToken),
    expiresIn: Number(body.expiresIn ?? 3600),
    // AWS may rotate the refresh token; keep the old one when it does not.
    refreshToken: typeof body.refreshToken === "string" ? body.refreshToken : refreshToken,
  }
}

export type RoleCredentials = { accessKeyId: string; secretAccessKey: string; sessionToken: string; expiration: number }

/** Short-lived credentials for one account and role (the portal's GetRoleCredentials). */
export async function getRoleCredentials(
  fetch: Fetch,
  region: string,
  accessToken: string,
  accountId: string,
  roleName: string,
): Promise<RoleCredentials> {
  const url = new URL(`${portalURL(region)}/federation/credentials`)
  url.searchParams.set("account_id", accountId)
  url.searchParams.set("role_name", roleName)
  const response = await fetch(url.toString(), { headers: { "x-amz-sso_bearer_token": accessToken } })
  const body = await json(response)
  if (!response.ok) throw fail("Getting AWS role credentials", response, body)
  const role = (body.roleCredentials ?? {}) as Record<string, unknown>
  return {
    accessKeyId: String(role.accessKeyId),
    secretAccessKey: String(role.secretAccessKey),
    sessionToken: String(role.sessionToken),
    expiration: Number(role.expiration),
  }
}

export async function pollToken(
  fetch: Fetch,
  region: string,
  client: Client,
  device: Device,
  options: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<Token> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const now = options.now ?? Date.now
  const deadline = now() + device.expiresIn * 1000
  let wait = Math.max(device.interval, 1) * 1000
  while (now() < deadline) {
    await sleep(wait)
    const result = await createToken(fetch, region, client, device.deviceCode)
    if (result.type === "token") return result.token
    if (result.type === "slow") wait += 5000
  }
  throw new SsoError("The AWS sign-in code expired before it was approved. Start the sign-in again.", "expired_token")
}

async function portalPages<T>(
  fetch: Fetch,
  region: string,
  accessToken: string,
  path: string,
  key: string,
): Promise<T[]> {
  const items: T[] = []
  let next: string | undefined
  do {
    const url = new URL(`${portalURL(region)}${path}`)
    url.searchParams.set("max_result", "100")
    if (next) url.searchParams.set("next_token", next)
    const response = await fetch(url.toString(), { headers: { "x-amz-sso_bearer_token": accessToken } })
    const body = await json(response)
    if (!response.ok) throw fail("Listing your AWS access", response, body)
    items.push(...((body[key] as T[] | undefined) ?? []))
    next = typeof body.nextToken === "string" && body.nextToken ? body.nextToken : undefined
  } while (next)
  return items
}

export const listAccounts = (fetch: Fetch, region: string, accessToken: string) =>
  portalPages<Account>(fetch, region, accessToken, "/assignment/accounts", "accountList")

export const listRoles = (fetch: Fetch, region: string, accessToken: string, accountId: string) =>
  portalPages<Role>(
    fetch,
    region,
    accessToken,
    `/assignment/roles?account_id=${encodeURIComponent(accountId)}`,
    "roleList",
  )

/**
 * Picks the account (or role) to use: the one asked for, else the only one. With several and none asked for, the
 * error lists them so the person can enter one.
 */
export function pick<T>(items: T[], wanted: string | undefined, id: (item: T) => string, describe: (item: T) => string, noun: string): T {
  const want = wanted?.trim()
  if (want) {
    const found = items.find((item) => id(item) === want)
    if (found) return found
    throw new SsoError(
      `Your AWS access has no ${noun} "${want}". Available: ${items.map(describe).join(", ") || "none"}.`,
      "not_found",
    )
  }
  if (items.length === 1) return items[0]
  if (items.length === 0) throw new SsoError(`Your AWS access has no ${noun}s.`, "not_found")
  throw new SsoError(`Choose a ${noun} and sign in again. Available: ${items.map(describe).join(", ")}.`, "ambiguous")
}

/** Normalizes what people paste as a start URL: `d-123.awsapps.com/start` or `https://…/start/#/`. */
export function normalizeStartUrl(input: string): string {
  let url = input.trim()
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  const parsed = new URL(url)
  parsed.hash = ""
  parsed.search = ""
  return parsed.toString().replace(/\/+$/, "")
}

export * as AwsSso from "./aws-sso.js"
