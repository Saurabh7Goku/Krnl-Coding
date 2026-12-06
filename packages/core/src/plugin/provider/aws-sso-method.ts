import { AIError, AuthenticationError } from "@opencode/ai/effect"
import type { BedrockCredentials } from "@opencode/ai/providers/amazon-bedrock"
import type { IntegrationOAuthMethodRegistration } from "@opencode/plugin/effect/integration"
import { Effect } from "effect"
import { Credential } from "../../credential.js"
import { Integration } from "../../integration.js"
import { Provider } from "../../provider.js"
import { AwsSso } from "./aws-sso.js"

export const AWS_SSO_METHOD = Integration.MethodID.make("aws-sso")

/** The name Bedrock provider settings use to ask for the signed-in role's credentials. */
export const AWS_SSO_CREDENTIAL_SOURCE = "krnl-aws-sso"

const REGIONS = [
  "us-east-1",
  "us-east-2",
  "us-west-2",
  "eu-west-1",
  "eu-west-2",
  "eu-west-3",
  "eu-central-1",
  "eu-north-1",
  "ap-south-1",
  "ap-southeast-1",
  "ap-southeast-2",
  "ap-northeast-1",
  "ap-northeast-2",
  "ca-central-1",
  "sa-east-1",
]

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

/**
 * What Krnl keeps to renew the SSO session, stored in the credential's `refresh` field (the part of a credential
 * that is never shown or sent anywhere but the SSO token endpoint).
 */
type Session = { refreshToken?: string; clientId: string; clientSecret: string; clientSecretExpiresAt: number }

const encodeSession = (session: Session) => JSON.stringify(session)

export function decodeSession(refresh: string): Session | undefined {
  try {
    const value = JSON.parse(refresh) as Partial<Session>
    if (typeof value.clientId !== "string" || typeof value.clientSecret !== "string") return undefined
    return {
      clientId: value.clientId,
      clientSecret: value.clientSecret,
      clientSecretExpiresAt: Number(value.clientSecretExpiresAt ?? 0),
      ...(typeof value.refreshToken === "string" ? { refreshToken: value.refreshToken } : {}),
    }
  } catch {
    return undefined
  }
}

/** The account and role a sign-in uses, from the credential's metadata. */
export function selection(credential: Credential.OAuth) {
  const meta = credential.metadata ?? {}
  const accountId = text(meta.accountId)
  const roleName = text(meta.roleName)
  const ssoRegion = text(meta.ssoRegion)
  if (!accountId || !roleName || !ssoRegion) return undefined
  return { accountId, roleName, ssoRegion, region: text(meta.region) || ssoRegion }
}

const credentialFor = (input: {
  token: AwsSso.Token
  session: Session
  now: number
  metadata: Record<string, string>
}) =>
  Credential.OAuth.make({
    type: "oauth",
    methodID: AWS_SSO_METHOD,
    access: input.token.accessToken,
    refresh: encodeSession({ ...input.session, refreshToken: input.token.refreshToken ?? input.session.refreshToken }),
    expires: input.now + input.token.expiresIn * 1000,
    metadata: input.metadata,
  })

/**
 * Finishes an approved sign-in: picks the account and role, checks the role can be assumed, and returns the
 * credential Krnl stores. Nothing is written outside Krnl's own credential store.
 */
export async function completeSignIn(input: {
  fetch: AwsSso.Fetch
  startUrl: string
  ssoRegion: string
  region: string
  accountId?: string
  roleName?: string
  client: AwsSso.Client
  token: AwsSso.Token
  now: number
}) {
  const accounts = await AwsSso.listAccounts(input.fetch, input.ssoRegion, input.token.accessToken)
  const account = AwsSso.pick(
    accounts,
    input.accountId,
    (item) => item.accountId,
    (item) => (item.accountName ? `${item.accountId} (${item.accountName})` : item.accountId),
    "account",
  )
  const roles = await AwsSso.listRoles(input.fetch, input.ssoRegion, input.token.accessToken, account.accountId)
  const role = AwsSso.pick(roles, input.roleName, (item) => item.roleName, (item) => item.roleName, "role")
  // Fails here, with AWS's reason, rather than on the first chat message.
  await AwsSso.getRoleCredentials(input.fetch, input.ssoRegion, input.token.accessToken, account.accountId, role.roleName)

  return credentialFor({
    token: input.token,
    session: {
      clientId: input.client.clientId,
      clientSecret: input.client.clientSecret,
      clientSecretExpiresAt: input.client.clientSecretExpiresAt,
    },
    now: input.now,
    metadata: {
      region: input.region,
      accountId: account.accountId,
      ...(account.accountName ? { accountName: account.accountName } : {}),
      roleName: role.roleName,
      startUrl: input.startUrl,
      ssoRegion: input.ssoRegion,
    },
  })
}

/** Renews the SSO access token with the stored refresh token. Fails when the SSO session itself has ended. */
export async function renew(fetch: AwsSso.Fetch, credential: Credential.OAuth, now: number) {
  const session = decodeSession(credential.refresh)
  const picked = selection(credential)
  if (!session?.refreshToken || !picked)
    throw new AwsSso.SsoError("Your AWS sign-in has ended. Sign in to AWS again.", "session_ended")
  const token = await AwsSso.refreshAccessToken(fetch, picked.ssoRegion, session, session.refreshToken)
  return credentialFor({ token, session, now, metadata: { ...(credential.metadata as Record<string, string>) } })
}

const authFailure = (message: string, cause?: unknown) =>
  new AIError({ reason: new AuthenticationError({ message, ...(cause === undefined ? {} : { cause }) }) })

/**
 * The signed-in role's credentials for Bedrock, fetched from the SSO portal and reused until five minutes before
 * they expire. `current` yields the active SSO credential, refreshed by Krnl when its access token is due.
 */
export function roleCredentialSource(input: {
  fetch: AwsSso.Fetch
  current: Effect.Effect<Credential.OAuth | undefined, unknown>
  now?: () => number
}): Effect.Effect<BedrockCredentials, AIError> {
  const now = input.now ?? Date.now
  let cached: { key: string; value: AwsSso.RoleCredentials } | undefined

  return Effect.gen(function* () {
    const credential = yield* input.current.pipe(
      Effect.mapError((cause) => authFailure("Your AWS sign-in has ended. Sign in to AWS again.", cause)),
    )
    if (!credential) return yield* Effect.fail(authFailure("Not signed in to AWS. Sign in to use Bedrock models."))
    const picked = selection(credential)
    if (!picked) return yield* Effect.fail(authFailure("The AWS sign-in is incomplete. Sign in to AWS again."))

    const key = `${credential.access}|${picked.accountId}|${picked.roleName}`
    if (!cached || cached.key !== key || cached.value.expiration - 5 * 60_000 <= now()) {
      const value = yield* Effect.tryPromise({
        try: () =>
          AwsSso.getRoleCredentials(input.fetch, picked.ssoRegion, credential.access, picked.accountId, picked.roleName),
        catch: (cause) =>
          authFailure(
            `Could not get credentials for role ${picked.roleName} in account ${picked.accountId}: ${
              cause instanceof Error ? cause.message : String(cause)
            }`,
            cause,
          ),
      })
      cached = { key, value }
    }
    return {
      region: picked.region,
      accessKeyId: cached.value.accessKeyId,
      secretAccessKey: cached.value.secretAccessKey,
      sessionToken: cached.value.sessionToken,
    }
  })
}

export const awsSsoMethod = (options: { fetch?: AwsSso.Fetch } = {}) => {
  const fetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
  return {
    integrationID: Provider.ID.amazonBedrock,
    method: {
      id: AWS_SSO_METHOD,
      type: "oauth",
      label: "AWS SSO (IAM Identity Center)",
      form: [
        {
          type: "string",
          key: "startUrl",
          title: "AWS access portal URL",
          description: "Your IAM Identity Center start URL, for example https://d-1234567890.awsapps.com/start",
          placeholder: "https://d-1234567890.awsapps.com/start",
          required: true,
          pattern: "\\S",
        },
        {
          type: "string",
          key: "ssoRegion",
          title: "Identity Center region",
          description: "The region your IAM Identity Center lives in.",
          default: "us-east-1",
          required: true,
          custom: true,
          options: REGIONS.map((region) => ({ value: region, label: region })),
        },
        {
          type: "string",
          key: "region",
          title: "Bedrock region",
          description: "Where Krnl calls Bedrock models.",
          default: "us-east-1",
          required: true,
          custom: true,
          options: REGIONS.map((region) => ({ value: region, label: region })),
        },
        {
          type: "string",
          key: "accountId",
          title: "AWS account ID (optional)",
          description: "Leave empty if you can access one account.",
          placeholder: "123456789012",
        },
        {
          type: "string",
          key: "roleName",
          title: "Role name (optional)",
          description: "Leave empty if the account gives you one role.",
          placeholder: "BedrockUser",
        },
      ],
    },
    authorize: (answer) =>
      Effect.gen(function* () {
        const startUrl = yield* Effect.try(() => AwsSso.normalizeStartUrl(text(answer.startUrl)))
        const ssoRegion = text(answer.ssoRegion) || "us-east-1"
        const region = text(answer.region) || ssoRegion
        const client = yield* Effect.tryPromise(() => AwsSso.registerClient(fetch, ssoRegion))
        const device = yield* Effect.tryPromise(() =>
          AwsSso.startDeviceAuthorization(fetch, ssoRegion, client, startUrl),
        )
        return {
          mode: "auto" as const,
          url: device.verificationUriComplete ?? device.verificationUri,
          instructions: `Confirm code ${device.userCode} in your browser`,
          callback: Effect.tryPromise(async () => {
            const token = await AwsSso.pollToken(fetch, ssoRegion, client, device)
            return completeSignIn({
              fetch,
              startUrl,
              ssoRegion,
              region,
              accountId: text(answer.accountId) || undefined,
              roleName: text(answer.roleName) || undefined,
              client,
              token,
              now: Date.now(),
            })
          }),
        }
      }),
    refresh: (credential) => Effect.tryPromise(() => renew(fetch, credential, Date.now())),
    label: (credential) => {
      const meta = credential.metadata ?? {}
      const account = typeof meta.accountName === "string" ? meta.accountName : meta.accountId
      return typeof account === "string" && typeof meta.roleName === "string"
        ? [account, meta.roleName, meta.region].filter((part) => typeof part === "string" && part).join(" · ")
        : undefined
    },
  } satisfies IntegrationOAuthMethodRegistration
}
