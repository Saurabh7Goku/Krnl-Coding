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

describe("session renewal and role credentials", () => {
  test("normalizes pasted start URLs", () => {
    expect(AwsSso.normalizeStartUrl("d-1.awsapps.com/start/#/")).toBe("https://d-1.awsapps.com/start")
    expect(AwsSso.normalizeStartUrl(" https://d-1.awsapps.com/start ")).toBe("https://d-1.awsapps.com/start")
  })

  test("renews with the refresh token and keeps it when AWS does not rotate it", async () => {
    const aws = fakeAws({ "/token": () => ok({ accessToken: "at2", expiresIn: 3600 }) })
    const token = await AwsSso.refreshAccessToken(aws.fetch, "us-east-1", client, "rt")
    expect(token).toEqual({ accessToken: "at2", expiresIn: 3600, refreshToken: "rt" })
    expect(JSON.parse(String(aws.calls[0].init?.body))).toMatchObject({ grantType: "refresh_token", refreshToken: "rt" })
  })

  test("gets role credentials for the chosen account and role", async () => {
    const aws = fakeAws({
      "/federation/credentials": ({ url }) => {
        const params = new URL(url).searchParams
        expect([params.get("account_id"), params.get("role_name")]).toEqual(["111", "BedrockUser"])
        return ok({ roleCredentials: { accessKeyId: "ASIA1", secretAccessKey: "s", sessionToken: "t", expiration: 5 } })
      },
    })
    expect(await AwsSso.getRoleCredentials(aws.fetch, "us-east-1", "at", "111", "BedrockUser")).toEqual({
      accessKeyId: "ASIA1",
      secretAccessKey: "s",
      sessionToken: "t",
      expiration: 5,
    })
  })
})

const portal = (extra: Record<string, (call: Call) => Response | Promise<Response>> = {}) =>
  fakeAws({
    "/assignment/accounts": () => ok({ accountList: [{ accountId: "111", accountName: "Dev" }] }),
    "/assignment/roles": () => ok({ roleList: [{ accountId: "111", roleName: "BedrockUser" }] }),
    "/federation/credentials": () =>
      ok({ roleCredentials: { accessKeyId: "ASIA1", secretAccessKey: "s", sessionToken: "t", expiration: 3_600_000 } }),
    ...extra,
  })

describe("completing the in-app sign-in", () => {
  test("stores the session in the credential and names account, role and regions", async () => {
    const { completeSignIn, decodeSession, AWS_SSO_METHOD } = await import("../../src/plugin/provider/aws-sso-method")
    const aws = portal()
    const credential = await completeSignIn({
      fetch: aws.fetch,
      startUrl: "https://d-1.awsapps.com/start",
      ssoRegion: "us-east-1",
      region: "us-west-2",
      client,
      token: { accessToken: "at", expiresIn: 3600, refreshToken: "rt" },
      now: 1000,
    })

    expect(credential.methodID).toBe(AWS_SSO_METHOD)
    expect(credential.access).toBe("at")
    expect(credential.expires).toBe(1000 + 3_600_000)
    expect(decodeSession(credential.refresh)).toEqual({ ...client, refreshToken: "rt" })
    expect(credential.metadata).toEqual({
      region: "us-west-2",
      accountId: "111",
      accountName: "Dev",
      roleName: "BedrockUser",
      startUrl: "https://d-1.awsapps.com/start",
      ssoRegion: "us-east-1",
    })
    // Checked the role before finishing; never touched ~/.aws (there is no file access in this path).
    expect(aws.calls.some((call) => call.url.includes("/federation/credentials"))).toBe(true)
  })

  test("with several accounts and none chosen, lists them", async () => {
    const { completeSignIn } = await import("../../src/plugin/provider/aws-sso-method")
    const aws = portal({ "/assignment/accounts": () => ok({ accountList: [{ accountId: "111" }, { accountId: "222" }] }) })
    await expect(
      completeSignIn({
        fetch: aws.fetch,
        startUrl: "https://d-1.awsapps.com/start",
        ssoRegion: "us-east-1",
        region: "us-east-1",
        client,
        token: { accessToken: "at", expiresIn: 3600 },
        now: 0,
      }),
    ).rejects.toThrow("111, 222")
  })

  test("a role that cannot be assumed fails the sign-in with the AWS reason", async () => {
    const { completeSignIn } = await import("../../src/plugin/provider/aws-sso-method")
    const aws = portal({
      "/federation/credentials": () =>
        new Response(JSON.stringify({ message: "No access" }), {
          status: 403,
          headers: { "x-amzn-errortype": "ForbiddenException" },
        }),
    })
    await expect(
      completeSignIn({
        fetch: aws.fetch,
        startUrl: "https://d-1.awsapps.com/start",
        ssoRegion: "us-east-1",
        region: "us-east-1",
        client,
        token: { accessToken: "at", expiresIn: 3600 },
        now: 0,
      }),
    ).rejects.toThrow("No access")
  })
})

describe("renewing and using the sign-in", () => {
  const signedIn = async () => {
    const { completeSignIn } = await import("../../src/plugin/provider/aws-sso-method")
    return completeSignIn({
      fetch: portal().fetch,
      startUrl: "https://d-1.awsapps.com/start",
      ssoRegion: "us-east-1",
      region: "eu-central-1",
      client,
      token: { accessToken: "at", expiresIn: 3600, refreshToken: "rt" },
      now: 0,
    })
  }

  test("renew trades the refresh token and keeps the selection", async () => {
    const { renew, decodeSession } = await import("../../src/plugin/provider/aws-sso-method")
    const aws = fakeAws({ "/token": () => ok({ accessToken: "at2", expiresIn: 1800, refreshToken: "rt2" }) })
    const next = await renew(aws.fetch, await signedIn(), 10_000)
    expect(next.access).toBe("at2")
    expect(next.expires).toBe(10_000 + 1_800_000)
    expect(decodeSession(next.refresh)?.refreshToken).toBe("rt2")
    expect(next.metadata?.roleName).toBe("BedrockUser")
  })

  test("renew without a refresh token asks to sign in again", async () => {
    const { renew } = await import("../../src/plugin/provider/aws-sso-method")
    const credential = await signedIn()
    const broken = { ...credential, refresh: JSON.stringify({ clientId: "cid", clientSecret: "secret" }) }
    await expect(renew(fakeAws({}).fetch, broken, 0)).rejects.toThrow("Sign in to AWS again")
  })

  test("the role credential source signs for the Bedrock region and reuses credentials until near expiry", async () => {
    const { roleCredentialSource } = await import("../../src/plugin/provider/aws-sso-method")
    const { Effect } = await import("effect")
    const credential = await signedIn()
    let issued = 0
    const aws = fakeAws({
      "/federation/credentials": () => {
        issued++
        return ok({ roleCredentials: { accessKeyId: `ASIA${issued}`, secretAccessKey: "s", sessionToken: "t", expiration: 3_600_000 } })
      },
    })
    let clock = 0
    const source = roleCredentialSource({ fetch: aws.fetch, current: Effect.succeed(credential), now: () => clock })

    const first = await Effect.runPromise(source)
    expect(first).toEqual({ region: "eu-central-1", accessKeyId: "ASIA1", secretAccessKey: "s", sessionToken: "t" })
    clock = 3_600_000 - 6 * 60_000
    expect((await Effect.runPromise(source)).accessKeyId).toBe("ASIA1")
    clock = 3_600_000 - 4 * 60_000
    expect((await Effect.runPromise(source)).accessKeyId).toBe("ASIA2")
  })

  test("the role credential source explains a missing sign-in", async () => {
    const { roleCredentialSource } = await import("../../src/plugin/provider/aws-sso-method")
    const { Effect } = await import("effect")
    const source = roleCredentialSource({ fetch: fakeAws({}).fetch, current: Effect.succeed(undefined) })
    const error = await Effect.runPromise(Effect.flip(source))
    expect(error.message).toContain("Not signed in to AWS")
  })
})
