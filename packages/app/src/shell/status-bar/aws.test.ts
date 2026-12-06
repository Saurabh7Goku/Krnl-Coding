import { describe, expect, test } from "bun:test"
import { awsStatusItem } from "./aws"

describe("AWS status item", () => {
  test("invites sign-in when Bedrock has no connection", () => {
    expect(awsStatusItem([])).toMatchObject({ text: "AWS · sign in", tone: "muted" })
    expect(awsStatusItem(undefined)).toMatchObject({ text: "AWS · sign in", tone: "muted" })
  })

  test("shows the SSO account and role when signed in", () => {
    expect(
      awsStatusItem([{ type: "credential", label: "Dev · BedrockUser · us-west-2", method: "oauth" }]),
    ).toMatchObject({ text: "AWS SSO · Dev · BedrockUser · us-west-2", tone: "ok" })
  })

  test("names an AWS profile or key connection", () => {
    expect(awsStatusItem([{ type: "credential", label: "work", method: "external" }]).text).toBe("AWS profile · work")
    expect(awsStatusItem([{ type: "credential", label: "", method: "key" }]).text).toBe("Bedrock key")
    expect(awsStatusItem([{ type: "env", name: "AWS_PROFILE" }]).text).toBe("AWS · AWS_PROFILE")
  })

  test("warns when the sign-in needs renewing", () => {
    expect(
      awsStatusItem([{ type: "credential", label: "Dev", method: "oauth", status: { message: "Token expired" } }]),
    ).toMatchObject({ text: "AWS SSO · sign in again", tone: "warn", title: "Token expired" })
  })
})
