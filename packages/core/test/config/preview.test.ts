import { describe, expect, test } from "bun:test"
import { Config } from "@krnl/core/config"
import { Option } from "effect"

const parse = (text: string) => Option.getOrThrow(Config.parseInline(text))

describe("preview config", () => {
  test("decodes dev servers and the check switch", () => {
    const doc = parse('{"preview":{"servers":[{"name":"web","command":"bun run dev","port":5173}],"check":false}}')

    expect(doc.info.preview?.servers?.[0]).toMatchObject({ name: "web", command: "bun run dev", port: 5173 })
    expect(doc.info.preview?.check).toBe(false)
  })

  test("drops an invalid servers value instead of rejecting the file", () => {
    const doc = parse('{"preview":{"servers":"x"},"snapshots":true}')

    expect(doc.info.preview?.servers).toBeUndefined()
    expect(doc.info.snapshots).toBe(true)
  })
})
