import { describe, expect, test } from "bun:test"
import { AwsSso } from "../../src/plugin/provider/aws-sso"

type Call = { url: string; init?: RequestInit }

/** A fake IAM Identity Center: answers by path, records every call. */
function fakeAws(routes: Record<string, (call: Call) => Response | Promise<Response>>) {
  const calls: Call[] = []
  const fetch: AwsSso.Fetch = async (url, init) => {
    calls.push({ url, init })
    const path = new URL(url).pathname
    const route = routes[path]
    if (!route) return new Response(JSON.stringify({ message: `no route ${path}` }), { status: 404 })
    return route({ url, init })
  }
  return { fetch, calls }
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const client: AwsSso.Client = { clientId: "cid", clientSecret: "secret", clientSecretExpiresAt: 1_900_000_000 }

describe("AWS SSO device flow", () => {
  test("registers a public client and starts device authorization against the SSO region", async () => {
    const aws = fakeAws({
      "/client/register": () => ok({ clientId: "cid", clientSecret: "secret", clientSecretExpiresAt: 1_900_000_000 }),
      "/device_authorization": () =>
        ok({
          deviceCode: "dev",
          userCode: "ABCD-EFGH",
          verificationUri: "https://device.sso.eu-west-1.amazonaws.com/",
          verificationUriComplete: "https://device.sso.eu-west-1.amazonaws.com/?user_code=ABCD-EFGH",
          expiresIn: 600,
          interval: 1,
        }),
    })
    const registered = await AwsSso.registerClient(aws.fetch, "eu-west-1")
    expect(registered).toEqual(client)
    expect(aws.calls[0].url).toBe("https://oidc.eu-west-1.amazonaws.com/client/register")
    expect(JSON.parse(String(aws.calls[0].init?.body))).toEqual({
      clientName: "krnl",
      clientType: "public",
      scopes: ["sso:account:access"],
    })

    const device = await AwsSso.startDeviceAuthorization(aws.fetch, "eu-west-1", registered, "https://d-1.awsapps.com/start")
    expect(device.userCode).toBe("ABCD-EFGH")
    expect(JSON.parse(String(aws.calls[1].init?.body)).startUrl).toBe("https://d-1.awsapps.com/start")
  })

  test("polls through pending and slow_down until the token arrives", async () => {
    const answers = [
      new Response(JSON.stringify({ error: "authorization_pending" }), { status: 400 }),
      new Response("{}", { status: 400, headers: { "x-amzn-errortype": "SlowDownException:http://internal" } }),
      ok({ accessToken: "at", expiresIn: 3600, refreshToken: "rt" }),
    ]
    const aws = fakeAws({ "/token": () => answers.shift()! })
    const waits: number[] = []
    const device: AwsSso.Device = { deviceCode: "dev", userCode: "u", verificationUri: "v", expiresIn: 600, interval: 2 }
    const token = await AwsSso.pollToken(aws.fetch, "us-east-1", client, device, {
      sleep: async (ms) => void waits.push(ms),
      now: () => 0,
    })
    expect(token).toEqual({ accessToken: "at", expiresIn: 3600, refreshToken: "rt" })
    expect(waits).toEqual([2000, 2000, 7000])
    expect(JSON.parse(String(aws.calls[0].init?.body)).grantType).toBe(AwsSso.DEVICE_GRANT)
  })

  test("a denied sign-in fails with the AWS reason", async () => {
    const aws = fakeAws({
      "/token": () => new Response(JSON.stringify({ error: "access_denied", error_description: "denied" }), { status: 400 }),
    })
    const device: AwsSso.Device = { deviceCode: "dev", userCode: "u", verificationUri: "v", expiresIn: 600, interval: 1 }
    await expect(
      AwsSso.pollToken(aws.fetch, "us-east-1", client, device, { sleep: async () => {}, now: () => 0 }),
    ).rejects.toThrow("access_denied")
  })

  test("an expired device code stops polling with a clear message", async () => {
    let clock = 0
    const aws = fakeAws({ "/token": () => new Response(JSON.stringify({ error: "authorization_pending" }), { status: 400 }) })
    const device: AwsSso.Device = { deviceCode: "dev", userCode: "u", verificationUri: "v", expiresIn: 5, interval: 1 }
    await expect(
      AwsSso.pollToken(aws.fetch, "us-east-1", client, device, {
        sleep: async (ms) => void (clock += ms),
        now: () => clock,
      }),
    ).rejects.toThrow("expired")
  })

  test("lists accounts across pages with the bearer header", async () => {
    const aws = fakeAws({
      "/assignment/accounts": ({ url }) =>
        new URL(url).searchParams.get("next_token")
          ? ok({ accountList: [{ accountId: "222", accountName: "Prod" }] })
          : ok({ accountList: [{ accountId: "111", accountName: "Dev" }], nextToken: "p2" }),
    })
    const accounts = await AwsSso.listAccounts(aws.fetch, "us-east-1", "at")
    expect(accounts.map((account) => account.accountId)).toEqual(["111", "222"])
    expect(aws.calls[0].url.startsWith("https://portal.sso.us-east-1.amazonaws.com/assignment/accounts")).toBe(true)
    expect((aws.calls[0].init?.headers as Record<string, string>)["x-amz-sso_bearer_token"]).toBe("at")
  })

  test("lists roles for one account", async () => {
    const aws = fakeAws({
      "/assignment/roles": ({ url }) => {
        expect(new URL(url).searchParams.get("account_id")).toBe("111")
        return ok({ roleList: [{ accountId: "111", roleName: "BedrockUser" }] })
      },
    })
    expect(await AwsSso.listRoles(aws.fetch, "us-east-1", "at", "111")).toEqual([
      { accountId: "111", roleName: "BedrockUser" },
    ])
  })
})

describe("picking an account or role", () => {
  const accounts = [
    { accountId: "111", accountName: "Dev" },
    { accountId: "222", accountName: "Prod" },
  ]
  const id = (account: { accountId: string }) => account.accountId
  const describe_ = (account: { accountId: string; accountName?: string }) => `${account.accountId} (${account.accountName})`

  test("takes the one asked for", () => {
    expect(AwsSso.pick(accounts, " 222 ", id, describe_, "account").accountId).toBe("222")
  })
  test("takes the only one when none is asked for", () => {
    expect(AwsSso.pick([accounts[0]], undefined, id, describe_, "account").accountId).toBe("111")
  })
  test("lists the choices when several exist", () => {
    expect(() => AwsSso.pick(accounts, "", id, describe_, "account")).toThrow("111 (Dev), 222 (Prod)")
  })
  test("says when the one asked for does not exist", () => {
    expect(() => AwsSso.pick(accounts, "333", id, describe_, "account")).toThrow('no account "333"')
  })
})

describe("AWS CLI compatible files", () => {
  test("names the token cache by the SHA-1 of the session name", () => {
    expect(AwsSso.cacheFileName("krnl")).toBe("5819b120659ea629757a7fff56b4cf4fd0098f5d.json")
  })

  test("writes the token cache in the AWS CLI format", () => {
    const cache = AwsSso.tokenCache({
      startUrl: "https://d-1.awsapps.com/start",
      region: "us-east-1",
      client,
      token: { accessToken: "at", expiresIn: 3600, refreshToken: "rt" },
      now: Date.UTC(2026, 11, 7, 10, 0, 0),
    })
    expect(cache).toEqual({
      startUrl: "https://d-1.awsapps.com/start",
      region: "us-east-1",
      accessToken: "at",
      expiresAt: "2026-12-07T11:00:00Z",
      clientId: "cid",
      clientSecret: "secret",
      registrationExpiresAt: new Date(1_900_000_000_000).toISOString().replace(/\.\d{3}Z$/, "Z"),
      refreshToken: "rt",
    })
  })

  test("adds the sso-session and profile sections without touching others", () => {
    const before = "[default]\nregion = us-west-2\n\n[profile other]\nregion = eu-west-1\n"
    const after = AwsSso.writeProfile(before, {
      profile: "krnl",
      session: "krnl",
      startUrl: "https://d-1.awsapps.com/start",
      ssoRegion: "us-east-1",
      accountId: "111",
      roleName: "BedrockUser",
      region: "us-west-2",
    })
    expect(after).toBe(
      [
        "[default]",
        "region = us-west-2",
        "",
        "[profile other]",
        "region = eu-west-1",
        "",
        "[sso-session krnl]",
        "sso_start_url = https://d-1.awsapps.com/start",
        "sso_region = us-east-1",
        "sso_registration_scopes = sso:account:access",
        "",
        "[profile krnl]",
        "sso_session = krnl",
        "sso_account_id = 111",
        "sso_role_name = BedrockUser",
        "region = us-west-2",
        "",
      ].join("\n"),
    )
  })

  test("signing in again replaces the profile in place and keeps CRLF files CRLF", () => {
    const before = "[profile krnl]\r\nsso_account_id = 111\r\n\r\n[profile other]\r\nregion = eu-west-1\r\n"
    const after = AwsSso.upsertIniSection(before, "profile krnl", { sso_account_id: "222" })
    expect(after).toBe("[profile krnl]\r\nsso_account_id = 222\r\n\r\n[profile other]\r\nregion = eu-west-1\r\n")
  })

  test("normalizes pasted start URLs", () => {
    expect(AwsSso.normalizeStartUrl("d-1.awsapps.com/start/#/")).toBe("https://d-1.awsapps.com/start")
    expect(AwsSso.normalizeStartUrl(" https://d-1.awsapps.com/start ")).toBe("https://d-1.awsapps.com/start")
  })
})

describe("completing the in-app sign-in", () => {
  test("writes the token cache and krnl profile, and stores a credential naming the profile", async () => {
    const { completeSignIn, AWS_SSO_METHOD } = await import("../../src/plugin/provider/aws-sso-method")
    const aws = fakeAws({
      "/assignment/accounts": () => ok({ accountList: [{ accountId: "111", accountName: "Dev" }] }),
      "/assignment/roles": () => ok({ roleList: [{ accountId: "111", roleName: "BedrockUser" }] }),
    })
    const written: Record<string, string> = {}
    let config = "[default]\nregion = us-west-2\n"
    const credential = await completeSignIn({
      fetch: aws.fetch,
      files: {
        readConfig: async () => config,
        writeConfig: async (content) => void (config = content),
        writeCache: async (name, content) => void (written[name] = content),
      },
      startUrl: "https://d-1.awsapps.com/start",
      ssoRegion: "us-east-1",
      region: "us-west-2",
      client,
      token: { accessToken: "at", expiresIn: 3600, refreshToken: "rt" },
      now: 0,
    })

    expect(JSON.parse(written[AwsSso.cacheFileName("krnl")]).refreshToken).toBe("rt")
    expect(config).toContain("[profile krnl]\nsso_session = krnl\nsso_account_id = 111\nsso_role_name = BedrockUser")
    expect(config.startsWith("[default]\nregion = us-west-2\n")).toBe(true)
    expect(credential.methodID).toBe(AWS_SSO_METHOD)
    expect(credential.expires).toBe(0)
    expect(credential.metadata).toMatchObject({ profile: "krnl", region: "us-west-2", accountId: "111", roleName: "BedrockUser" })
  })

  test("with several accounts and none chosen, writes nothing and lists them", async () => {
    const { completeSignIn } = await import("../../src/plugin/provider/aws-sso-method")
    const aws = fakeAws({
      "/assignment/accounts": () => ok({ accountList: [{ accountId: "111" }, { accountId: "222" }] }),
    })
    let wrote = false
    await expect(
      completeSignIn({
        fetch: aws.fetch,
        files: {
          readConfig: async () => "",
          writeConfig: async () => void (wrote = true),
          writeCache: async () => void (wrote = true),
        },
        startUrl: "https://d-1.awsapps.com/start",
        ssoRegion: "us-east-1",
        region: "us-east-1",
        client,
        token: { accessToken: "at", expiresIn: 3600 },
        now: 0,
      }),
    ).rejects.toThrow("111, 222")
    expect(wrote).toBe(false)
  })
})
