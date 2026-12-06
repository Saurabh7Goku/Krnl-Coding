import type { IntegrationOAuthMethodRegistration } from "@opencode/plugin/effect/integration"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { Credential } from "../../credential.js"
import { Integration } from "../../integration.js"
import { Provider } from "../../provider.js"
import { AwsSso } from "./aws-sso.js"

export const AWS_SSO_METHOD = Integration.MethodID.make("aws-sso")

/** The profile and session Krnl writes. Fixed names, so signing in again replaces them instead of piling up. */
export const KRNL_PROFILE = "krnl"
export const KRNL_SESSION = "krnl"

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

const awsDir = () => path.join(Global.Path.home, ".aws")
const configFile = () => process.env.AWS_CONFIG_FILE ?? path.join(awsDir(), "config")
const cacheDir = () => path.join(awsDir(), "sso", "cache")

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

export type SsoFiles = {
  readConfig: () => Promise<string>
  writeConfig: (content: string) => Promise<void>
  writeCache: (name: string, content: string) => Promise<void>
}

const diskFiles: SsoFiles = {
  readConfig: () => readFile(configFile(), "utf8").catch(() => ""),
  writeConfig: async (content) => {
    await mkdir(path.dirname(configFile()), { recursive: true })
    await writeFile(configFile(), content, "utf8")
  },
  writeCache: async (name, content) => {
    await mkdir(cacheDir(), { recursive: true })
    await writeFile(path.join(cacheDir(), name), content, { encoding: "utf8", mode: 0o600 })
  },
}

/**
 * Finishes an approved sign-in: picks the account and role, writes the token cache and profile, and returns the
 * credential Krnl stores. Its metadata names the profile; the Bedrock plugin turns that into provider settings.
 */
export async function completeSignIn(input: {
  fetch: AwsSso.Fetch
  files: SsoFiles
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

  await input.files.writeCache(
    AwsSso.cacheFileName(KRNL_SESSION),
    JSON.stringify(
      AwsSso.tokenCache({
        startUrl: input.startUrl,
        region: input.ssoRegion,
        client: input.client,
        token: input.token,
        now: input.now,
      }),
      null,
      2,
    ),
  )
  await input.files.writeConfig(
    AwsSso.writeProfile(await input.files.readConfig(), {
      profile: KRNL_PROFILE,
      session: KRNL_SESSION,
      startUrl: input.startUrl,
      ssoRegion: input.ssoRegion,
      accountId: account.accountId,
      roleName: role.roleName,
      region: input.region,
    }),
  )

  return Credential.OAuth.make({
    type: "oauth",
    methodID: AWS_SSO_METHOD,
    access: input.token.accessToken,
    refresh: "",
    // The AWS SDK refreshes the SSO token from the cache file; Krnl never refreshes this one itself.
    expires: 0,
    metadata: {
      profile: KRNL_PROFILE,
      region: input.region,
      accountId: account.accountId,
      ...(account.accountName ? { accountName: account.accountName } : {}),
      roleName: role.roleName,
      startUrl: input.startUrl,
      ssoRegion: input.ssoRegion,
    },
  })
}

export const awsSsoMethod = (options: { fetch?: AwsSso.Fetch; files?: SsoFiles } = {}) => {
  const fetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
  const files = options.files ?? diskFiles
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
              files,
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
    label: (credential) => {
      const meta = credential.metadata ?? {}
      const account = typeof meta.accountName === "string" ? meta.accountName : meta.accountId
      return typeof account === "string" && typeof meta.roleName === "string"
        ? [account, meta.roleName, meta.region].filter((part) => typeof part === "string" && part).join(" · ")
        : undefined
    },
  } satisfies IntegrationOAuthMethodRegistration
}
