import { expect, test } from "bun:test"
import { Env } from "../src/env"

test("session environment omits server credentials", () => {
  const previousPassword = process.env.KRNL_PASSWORD
  const previousLegacyPassword = process.env.KRNL_SERVER_PASSWORD
  const previousValue = process.env.KRNL_SESSION_ENV_TEST
  process.env.KRNL_PASSWORD = "password"
  process.env.KRNL_SERVER_PASSWORD = "legacy"
  process.env.KRNL_SESSION_ENV_TEST = "included"

  const environment = Env.session()

  if (previousPassword === undefined) delete process.env.KRNL_PASSWORD
  else process.env.KRNL_PASSWORD = previousPassword
  if (previousLegacyPassword === undefined) delete process.env.KRNL_SERVER_PASSWORD
  else process.env.KRNL_SERVER_PASSWORD = previousLegacyPassword
  if (previousValue === undefined) delete process.env.KRNL_SESSION_ENV_TEST
  else process.env.KRNL_SESSION_ENV_TEST = previousValue

  expect(environment.KRNL_PASSWORD).toBeUndefined()
  expect(environment.KRNL_SERVER_PASSWORD).toBeUndefined()
  expect(environment.KRNL_SESSION_ENV_TEST).toBe("included")
})
