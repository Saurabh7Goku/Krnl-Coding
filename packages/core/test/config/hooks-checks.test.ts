import { describe, expect, test } from "bun:test"
import { Config } from "@krnl/core/config"
import { Option } from "effect"

const parse = (text: string) => Option.getOrThrow(Config.parseInline(text))

describe("hooks and checks config", () => {
  test("decodes hooks and explicit checks", () => {
    const doc = parse(
      JSON.stringify({
        hooks: {
          before_tool: [{ command: "node guard.js", tools: ["shell"] }],
          after_edit: [{ command: "eslint $FILE", extensions: [".ts"] }],
        },
        checks: { lint: "bun run lint $FILES", test: "bun test $TESTS", retries: 2 },
      }),
    )

    expect(doc.info.hooks?.before_tool?.[0]?.tools).toEqual(["shell"])
    expect(doc.info.hooks?.after_edit?.[0]?.extensions).toEqual([".ts"])
    expect(doc.info.checks).toMatchObject({ lint: "bun run lint $FILES", test: "bun test $TESTS", retries: 2 })
  })

  test("accepts checks: auto", () => {
    expect(parse('{"checks":"auto"}').info.checks).toBe("auto")
  })

  test("drops an invalid hooks value instead of rejecting the file", () => {
    const doc = parse('{"hooks":{"after_edit":"nope"},"snapshots":true}')

    expect(doc.info.hooks?.after_edit).toBeUndefined()
    expect(doc.info.snapshots).toBe(true)
  })
})
