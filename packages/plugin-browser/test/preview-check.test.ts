import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { PreviewCheck } from "../src/preview-check"

const setup = (options: { errors?: readonly string[][]; tabs?: boolean; reload?: boolean; enabled?: boolean } = {}) => {
  const reloads: string[] = []
  let round = 0
  const check = PreviewCheck.make({
    enabled: () => Effect.succeed(options.enabled ?? true),
    tabs: () => (options.tabs === false ? [] : [{ name: "web", tabID: "tab_1" }]),
    reload: (_sessionID, tabID) =>
      Effect.sync(() => {
        reloads.push(tabID)

        return options.reload ?? true
      }),
    errors: () =>
      Effect.sync(() => {
        const list = options.errors?.[Math.min(round, (options.errors?.length ?? 1) - 1)] ?? []

        round += 1

        return list
      }),
  })
  const idle = () => Effect.runPromise(check.idle("ses_1"))

  return { check, reloads, idle }
}

describe("PreviewCheck", () => {
  test("does nothing without a UI edit", async () => {
    const { check, reloads, idle } = setup({ errors: [["boom"]] })

    expect(await idle()).toBeUndefined()
    check.edited("ses_1", ["src/server.ts"])
    expect(await idle()).toBeUndefined()
    expect(reloads).toHaveLength(0)
  })

  test("a UI edit with console errors sends them back, then passes once clean", async () => {
    const { check, idle } = setup({ errors: [["TypeError: x is undefined"], []] })

    check.edited("ses_1", ["src/App.tsx"])
    const message = await idle()

    expect(message).toContain("round 1 of 3")
    expect(message).toContain("TypeError: x is undefined")
    expect(message).toContain("untrusted")
    expect(await idle()).toBeUndefined()
    expect(await idle()).toBeUndefined()
  })

  test("stops after three failing rounds until the next user message", async () => {
    const { check, idle } = setup({ errors: [["boom"]] })

    check.edited("ses_1", ["styles.css"])
    expect(await idle()).toContain("round 1 of 3")
    expect(await idle()).toContain("round 2 of 3")
    expect(await idle()).toContain("round 3 of 3")
    expect(await idle()).toBeUndefined()
    check.prompt("ses_1", { source: "preview-check" })
    expect(await idle()).toBeUndefined()
    check.prompt("ses_1", undefined)
    expect(await idle()).toContain("round 1 of 3")
  })

  test("skips when the tab is gone, there is no preview, or the check is off", async () => {
    for (const options of [{ reload: false }, { tabs: false }, { enabled: false }]) {
      const { check, idle } = setup({ ...options, errors: [["boom"]] })

      check.edited("ses_1", ["page.vue"])
      expect(await idle()).toBeUndefined()
    }
  })

  test("long and many errors are capped", async () => {
    const many = Array.from({ length: 30 }, (_, index) => `error ${index} ${"x".repeat(400)}`)
    const { check, idle } = setup({ errors: [many] })

    check.edited("ses_1", ["a.jsx"])
    const message = (await idle()) ?? ""

    expect(message).toContain("error 19")
    expect(message).not.toContain("error 20 ")
    expect(message.split("\n").every((line) => line.length <= 302)).toBe(true)
  })

  test("UI files come from edit metadata, or a write call's path", () => {
    expect(PreviewCheck.uiFiles("edit", {}, { files: [{ file: "src/App.tsx" }, { file: "src/db.ts" }] })).toEqual(["src/App.tsx"])
    expect(PreviewCheck.uiFiles("write", { path: "index.html" }, undefined)).toEqual(["index.html"])
    expect(PreviewCheck.uiFiles("read", { path: "index.html" }, undefined)).toEqual([])
  })

  test("the check waits for the session's own subagent, not a background shell", () => {
    const shell = { kind: "shell", sessionID: "ses_1" }
    const subagent = { kind: "subagent", sessionID: "ses_1" }

    expect(PreviewCheck.waiting("ses_1", [shell])).toBe(false)
    expect(PreviewCheck.waiting("ses_1", [subagent])).toBe(true)
    expect(PreviewCheck.waiting("ses_1", [{ kind: "subagent", sessionID: "ses_2" }])).toBe(false)
  })
})
