import { describe, expect, test } from "bun:test"
import { ToolFailure } from "@krnl/ai/effect"
import { Cause, Effect, Exit } from "effect"
import type { ToolHooks } from "@krnl/plugin/effect/tool"
import type { SessionHooks } from "@krnl/plugin/effect/session"
import type { CheckRun } from "@krnl/core/checks/run"
import { HooksConfigPlugin } from "@krnl/core/plugin/hooks-config"
import type { ConfigChecks } from "@krnl/schema/config/checks"
import type { ConfigHooks } from "@krnl/schema/config/hooks"
import { host } from "./host"

type Captured = {
  before?: (event: ToolHooks["execute.before"]) => Effect.Effect<void, unknown>
  after?: (event: ToolHooks["execute.after"]) => Effect.Effect<void>
  prompt?: (event: SessionHooks["prompt"]) => Effect.Effect<void>
  idle?: (event: SessionHooks["experimental.idle"]) => Effect.Effect<void>
}

const setup = async (settings: { hooks?: unknown; checks?: unknown }, statuses: Map<string, CheckRun.Outcome["status"]>) => {
  const captured: Captured = {}
  const synthetic: { sessionID: string; text: string; metadata?: unknown }[] = []
  const commands: string[] = []
  const ctx = host({
    tool: {
      transform: () => Effect.die("unused tool.transform"),
      reload: () => Effect.die("unused tool.reload"),
      list: () => Effect.die("unused tool.list"),
      hook: (name, callback) => {
        // Hook names and callbacks are correlated, but TypeScript does not narrow this generic registration API.
        // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
        if (name === "execute.before") captured.before = callback as unknown as Captured["before"]
        // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
        if (name === "execute.after") captured.after = callback as unknown as Captured["after"]

        return Effect.succeed({ dispose: Effect.void })
      },
    },
    session: {
      hook: (name, callback) => {
        // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
        if (name === "prompt") captured.prompt = callback as unknown as Captured["prompt"]
        // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
        if (name === "experimental.idle") captured.idle = callback as unknown as Captured["idle"]

        return Effect.succeed({ dispose: Effect.void })
      },
      synthetic: (input) =>
        Effect.sync(() => {
          synthetic.push(input)

          // SAFETY: the plugin ignores the admitted message it gets back.
          return undefined as never
        }),
    },
  })

  await Effect.runPromise(
    HooksConfigPlugin.install(ctx, {
      settings: () => ({
        // SAFETY: test configs carry only the fields the plugin reads.
        hooks: settings.hooks as ConfigHooks.Info | undefined,
        // SAFETY: as above.
        checks: settings.checks as ConfigChecks.Info | undefined,
      }),
      run: (input) =>
        Effect.sync(() => {
          commands.push(input.command)
          const status = statuses.get(input.command) ?? "passed"

          return { status, output: `${input.command}: ${status}` }
        }),
      affectedTests: () => [],
      detect: () => Effect.succeed({}),
      exists: () => true,
      quote: () => Effect.succeed((file: string) => file),
    }).pipe(Effect.scoped),
  )

  return { captured, synthetic, commands }
}

// SAFETY: test events carry only the fields the plugin reads.
const editEvent = (tool: string, files: string[]) =>
  ({
    tool,
    sessionID: "ses_1",
    agent: "build",
    status: "completed",
    input: {},
    result: { content: [{ type: "text", text: "Edited." }], metadata: { files: files.map((file) => ({ file })) } },
  }) as unknown as ToolHooks["execute.after"]

describe("krnl.hooks plugin", () => {
  test("lint failures are added to the edit result", async () => {
    const { captured } = await setup({ checks: { lint: "lint $FILES" } }, new Map([["lint src/a.ts", "failed"]]))
    const event = editEvent("edit", ["src/a.ts"])

    await Effect.runPromise(captured.after!(event))
    const content = event.status === "completed" ? event.result.content : []

    expect(JSON.stringify(content)).toContain("Check `lint src/a.ts` failed")
  })

  test("non-edit tools are left alone", async () => {
    const { captured, commands } = await setup({ checks: { lint: "lint $FILES" } }, new Map())
    const event = editEvent("read", ["src/a.ts"])

    await Effect.runPromise(captured.after!(event))
    expect(commands).toHaveLength(0)
  })

  test("idle after a failing edit admits one synthetic message", async () => {
    const { captured, synthetic } = await setup({ checks: { lint: "lint $FILES" } }, new Map([["lint src/a.ts", "failed"]]))

    await Effect.runPromise(captured.after!(editEvent("edit", ["src/a.ts"])))
    await Effect.runPromise(captured.idle!({ sessionID: "ses_1", background: [] } as never))
    expect(synthetic).toHaveLength(1)
    expect(synthetic[0]?.metadata).toEqual({ source: "checks" })
  })

  test("the gate's own message does not reset the round counter", async () => {
    const { captured, synthetic } = await setup(
      { checks: { lint: "lint $FILES", retries: 1 } },
      new Map([["lint src/a.ts", "failed"]]),
    )

    await Effect.runPromise(captured.after!(editEvent("edit", ["src/a.ts"])))
    await Effect.runPromise(captured.idle!({ sessionID: "ses_1", background: [] } as never))
    await Effect.runPromise(captured.prompt!({ sessionID: "ses_1", metadata: { source: "checks" } } as never))
    await Effect.runPromise(captured.idle!({ sessionID: "ses_1", background: [] } as never))
    expect(synthetic).toHaveLength(1)
  })

  test("a blocking before_tool hook rejects the call with a ToolFailure", async () => {
    const { captured } = await setup(
      { hooks: { before_tool: [{ command: "guard", tools: ["shell"] }] } },
      new Map([["guard", "blocked"]]),
    )
    const exit = await Effect.runPromiseExit(
      captured.before!({ tool: "shell", sessionID: "ses_1", input: {} } as never),
    )

    const error = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined

    expect(error).toBeInstanceOf(ToolFailure)
    expect(error instanceof ToolFailure ? error.message : "").toContain("Blocked by hook `guard`")
  })

  test("with no hooks or checks configured nothing runs", async () => {
    const { captured, commands, synthetic } = await setup({}, new Map())

    await Effect.runPromise(captured.after!(editEvent("edit", ["src/a.ts"])))
    await Effect.runPromise(captured.idle!({ sessionID: "ses_1", background: [] } as never))
    expect(commands).toHaveLength(0)
    expect(synthetic).toHaveLength(0)
  })

  test("a write call is checked by its input path, since its result lists no files", async () => {
    const { captured, commands } = await setup({ checks: { lint: "lint $FILES" } }, new Map())
    // SAFETY: the real write tool's result is `{ output }` with no metadata; only the fields the plugin reads are set.
    const event = {
      tool: "write",
      sessionID: "ses_1",
      agent: "build",
      status: "completed",
      input: { path: "src/new.ts", content: "export {}" },
      result: { content: [{ type: "text", text: "Created file successfully: src/new.ts" }] },
    } as unknown as ToolHooks["execute.after"]

    await Effect.runPromise(captured.after!(event))
    expect(commands).toEqual(["lint src/new.ts"])
  })

  test("files outside the project are not checked", async () => {
    const { captured, commands } = await setup({ checks: { lint: "lint $FILES" } }, new Map())

    await Effect.runPromise(captured.after!(editEvent("edit", ["../other/a.ts", "/elsewhere/b.ts"])))
    expect(commands).toHaveLength(0)
  })

  test("the gate waits for the session's own subagent but not for a background shell", async () => {
    const { captured, synthetic } = await setup({ checks: { lint: "lint $FILES" } }, new Map([["lint src/a.ts", "failed"]]))
    const subagent = { kind: "subagent", sessionID: "ses_1", childSessionID: "ses_2", agent: "general", description: "x" }
    const shell = { kind: "shell", sessionID: "ses_1", shellID: "sh_1", command: "bun run dev" }

    await Effect.runPromise(captured.after!(editEvent("edit", ["src/a.ts"])))
    await Effect.runPromise(captured.idle!({ sessionID: "ses_1", background: [subagent] } as never))
    expect(synthetic).toHaveLength(0)
    await Effect.runPromise(captured.idle!({ sessionID: "ses_1", background: [shell] } as never))
    expect(synthetic).toHaveLength(1)
  })
})
