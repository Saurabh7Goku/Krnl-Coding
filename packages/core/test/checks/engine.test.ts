import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { CheckEngine } from "@krnl/core/checks/engine"
import type { CheckRun } from "@krnl/core/checks/run"
import type { ConfigChecks } from "@krnl/schema/config/checks"
import type { ConfigHooks } from "@krnl/schema/config/hooks"

type Status = CheckRun.Outcome["status"]

/** A runner that answers each command with its scripted statuses in order (the last one repeats). */
const fakeRunner = (script: ReadonlyMap<string, readonly Status[]>) => {
  const calls: { command: string; env: ReadonlyMap<string, string> }[] = []
  const used = new Map<string, number>()
  const run: CheckRun.Runner = (input) =>
    Effect.sync(() => {
      calls.push({ command: input.command, env: input.env })
      const statuses = script.get(input.command) ?? ["passed"]
      const index = used.get(input.command) ?? 0

      used.set(input.command, index + 1)
      const status = statuses[Math.min(index, statuses.length - 1)] ?? "passed"

      return { status, output: `${input.command} said ${status}` }
    })

  return { run, calls }
}

const make = (options: {
  hooks?: ConfigHooks.Info
  checks?: ConfigChecks.Commands
  script?: ReadonlyMap<string, readonly Status[]>
  affected?: readonly string[]
  exists?: (file: string) => boolean
  quote?: CheckRun.Quote
}) => {
  const runner = fakeRunner(options.script ?? new Map())
  const engine = CheckEngine.make({
    // SAFETY: test configs carry only the fields the engine reads.
    hooks: (options.hooks ?? {}) as ConfigHooks.Info,
    // SAFETY: as above.
    checks: (options.checks ?? {}) as ConfigChecks.Commands,
    run: runner.run,
    directory: "/project",
    affectedTests: () => options.affected ?? [],
    exists: options.exists,
    quote: options.quote,
  })

  return { engine, calls: runner.calls }
}

const run = <A>(effect: Effect.Effect<A>) => Effect.runPromise(effect)

describe("CheckEngine", () => {
  test("before_tool blocks on exit 2 and only for matching tools", async () => {
    const { engine, calls } = make({
      hooks: { before_tool: [{ command: "guard", tools: ["shell"] }] },
      script: new Map([["guard", ["blocked"]]]),
    })

    expect(await run(engine.beforeTool({ tool: "read", input: {}, sessionID: "s" }))).toEqual({})
    expect(calls).toHaveLength(0)
    const result = await run(engine.beforeTool({ tool: "shell", input: { command: "rm -rf /" }, sessionID: "s" }))

    expect(result.block).toContain("Blocked by hook `guard`")
    expect(calls[0]?.env.get("KRNL_TOOL")).toBe("shell")
    expect(calls[0]?.env.get("KRNL_TOOL_INPUT")).toBe('{"command":"rm -rf /"}')
  })

  test("before_tool wildcard patterns and passing hooks", async () => {
    const { engine } = make({ hooks: { before_tool: [{ command: "guard", tools: ["code_*"] }] } })

    expect(await run(engine.beforeTool({ tool: "code_find", input: {}, sessionID: "s" }))).toEqual({})
  })

  test("afterEdit runs lint on the edited files and reports failures", async () => {
    const { engine } = make({
      checks: { lint: "eslint $FILES" },
      script: new Map([["eslint src/a.ts", ["failed"]]]),
    })
    const text = await run(engine.afterEdit({ sessionID: "s", files: ["src/a.ts"] }))

    expect(text).toContain("Check `eslint src/a.ts` failed")
  })

  test("afterEdit hooks honor extensions and get $FILE", async () => {
    const { engine, calls } = make({
      hooks: { after_edit: [{ command: "fmt $FILE", extensions: [".ts"] }] },
      script: new Map([["fmt src/a.ts", ["failed"]]]),
    })
    const text = await run(engine.afterEdit({ sessionID: "s", files: ["src/a.ts", "README.md"] }))

    expect(calls.map((call) => call.command)).toEqual(["fmt src/a.ts"])
    expect(calls[0]?.env.get("KRNL_FILE")).toBe("src/a.ts")
    expect(text).toContain("Check `fmt src/a.ts` failed")
  })

  test("afterEdit is silent when everything passes", async () => {
    const { engine } = make({ checks: { lint: "eslint $FILES" } })

    expect(await run(engine.afterEdit({ sessionID: "s", files: ["src/a.ts"] }))).toBe("")
  })

  test("idle does nothing when the session edited nothing", async () => {
    const { engine, calls } = make({ checks: { typecheck: "tsc" } })

    expect(await run(engine.idle("s"))).toBeUndefined()
    expect(calls).toHaveLength(0)
  })

  test("idle gates until checks pass, then stops", async () => {
    const { engine, calls } = make({
      checks: { typecheck: "tsc" },
      script: new Map([["tsc", ["failed", "passed"]]]),
    })

    await run(engine.afterEdit({ sessionID: "s", files: ["src/a.ts"] }))
    const first = await run(engine.idle("s"))

    expect(first).toContain("round 1 of 3")
    expect(first).toContain("Check `tsc` failed")
    expect(await run(engine.idle("s"))).toBeUndefined()
    const count = calls.length

    expect(await run(engine.idle("s"))).toBeUndefined()
    expect(calls).toHaveLength(count)
  })

  test("idle gives up after retries and resumes after the next prompt", async () => {
    const { engine } = make({ checks: { typecheck: "tsc", retries: 2 }, script: new Map([["tsc", ["failed"]]]) })

    await run(engine.afterEdit({ sessionID: "s", files: ["src/a.ts"] }))
    expect(await run(engine.idle("s"))).toContain("round 1 of 2")
    expect(await run(engine.idle("s"))).toContain("round 2 of 2")
    expect(await run(engine.idle("s"))).toBeUndefined()
    engine.prompt("s")
    expect(await run(engine.idle("s"))).toContain("round 1 of 2")
  })

  test("test check runs the affected tests", async () => {
    const { engine, calls } = make({ checks: { test: "bun test $TESTS" }, affected: ["src/a.test.ts"] })

    await run(engine.afterEdit({ sessionID: "s", files: ["src/a.ts"] }))
    await run(engine.idle("s"))
    expect(calls.map((call) => call.command)).toEqual(["bun test src/a.test.ts"])
  })

  test("test check skips when no affected tests are found", async () => {
    const { engine, calls } = make({ checks: { test: "bun test $TESTS" } })

    await run(engine.afterEdit({ sessionID: "s", files: ["src/a.ts"] }))
    expect(await run(engine.idle("s"))).toBeUndefined()
    expect(calls).toHaveLength(0)
  })

  test("unavailable commands are reported but do not block", async () => {
    const { engine } = make({
      hooks: { before_tool: [{ command: "guard" }] },
      checks: { typecheck: "tsc" },
      script: new Map([
        ["guard", ["unavailable"]],
        ["tsc", ["unavailable"]],
      ]),
    })

    expect(await run(engine.beforeTool({ tool: "shell", input: {}, sessionID: "s" }))).toEqual({})
    await run(engine.afterEdit({ sessionID: "s", files: ["src/a.ts"] }))
    expect(await run(engine.idle("s"))).toBeUndefined()
  })

  test("sessions are independent", async () => {
    const { engine } = make({ checks: { typecheck: "tsc" }, script: new Map([["tsc", ["failed"]]]) })

    await run(engine.afterEdit({ sessionID: "a", files: ["src/a.ts"] }))
    expect(await run(engine.idle("b"))).toBeUndefined()
    expect(await run(engine.idle("a"))).toContain("round 1 of 3")
  })

  test("commands get paths quoted for the user's shell", async () => {
    const { engine, calls } = make({
      checks: { lint: "lint $FILES" },
      hooks: { after_edit: [{ command: "fmt $FILE" }] },
      quote: (file) => `'${file}'`,
    })

    await run(engine.afterEdit({ sessionID: "s", files: ["app/(home)/page.tsx"] }))
    expect(calls.map((call) => call.command)).toEqual(["fmt 'app/(home)/page.tsx'", "lint 'app/(home)/page.tsx'"])
  })

  test("lint without $FILES runs only at the finish gate, not after each edit", async () => {
    const { engine, calls } = make({ checks: { lint: "eslint ." } })

    expect(await run(engine.afterEdit({ sessionID: "s", files: ["src/a.ts"] }))).toBe("")
    expect(calls).toHaveLength(0)
    await run(engine.idle("s"))
    expect(calls.map((call) => call.command)).toEqual(["eslint ."])
  })

  test("files deleted since they were edited are left out of the gate", async () => {
    const present = new Set(["src/a.ts", "src/b.ts"])
    const { engine, calls } = make({ checks: { lint: "eslint $FILES" }, exists: (file) => present.has(file) })

    await run(engine.afterEdit({ sessionID: "s", files: ["src/a.ts", "src/b.ts"] }))
    present.delete("src/b.ts")
    calls.length = 0
    await run(engine.idle("s"))
    expect(calls.map((call) => call.command)).toEqual(["eslint src/a.ts"])

    present.delete("src/a.ts")
    await run(engine.afterEdit({ sessionID: "t", files: ["src/a.ts"] }))
    calls.length = 0
    expect(await run(engine.idle("t"))).toBeUndefined()
    expect(calls).toHaveLength(0)
  })
})
