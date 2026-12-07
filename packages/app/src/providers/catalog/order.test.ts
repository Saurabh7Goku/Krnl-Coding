import { expect, test } from "bun:test"
import { popularProviders } from "./order"

test("Krnl lists Amazon Bedrock first and no Krnl-hosted providers", () => {
  expect(popularProviders[0]).toBe("amazon-bedrock")
  expect(popularProviders).not.toContain("krnl")
  expect(popularProviders).not.toContain("krnl-go")
})
