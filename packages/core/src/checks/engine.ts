export * as CheckEngine from "./engine.js"

import { Effect } from "effect"
import path from "path"
import type { ConfigChecks } from "@krnl/schema/config/checks"
import type { ConfigHooks } from "@krnl/schema/config/hooks"
import { CheckRun } from "./run.js"

export type Input = {
  readonly hooks: ConfigHooks.Info
  readonly checks: ConfigChecks.Commands
  readonly run: CheckRun.Runner
  readonly directory: string
  /** The tests the code graph links to the edited files. */
  readonly affectedTests: (files: readonly string[]) => readonly string[]
}

export type ToolEvent = { readonly tool: string; readonly input: unknown; readonly sessionID: string }

export type EditEvent = { readonly sessionID: string; readonly files: readonly string[] }

const DEFAULT_RETRIES = 3
const CHECK_TIMEOUT_MS = 120_000
const HOOK_TIMEOUT_MS = 30_000
const MAX_INPUT_CHARS = 32 * 1024

type Session = { edited: Set<string>; rounds: number }

type Ran = { readonly command: string; readonly outcome: CheckRun.Outcome }

/** A failing (or unrunnable) command as the agent reads it. */
function report(ran: Ran) {
  if (ran.outcome.status === "unavailable") return `\n\nCheck \`${ran.command}\` could not run (failed to start or timed out).`

  return `\n\nCheck \`${ran.command}\` failed:\n${ran.outcome.output}`
}

const failed = (ran: Ran) => ran.outcome.status === "failed" || ran.outcome.status === "blocked"

/** Shell-style pattern match with `*` as the only wildcard. */
function matches(pattern: string, name: string) {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*")

  return new RegExp(`^${source}$`).test(name)
}

/** Decides which hooks and checks run, and what the agent is told about them. Holds per-session state. */
export function make(input: Input) {
  const sessions = new Map<string, Session>()
  const retries = input.checks.retries ?? DEFAULT_RETRIES
  const checkTimeout = input.checks.timeout_ms ?? CHECK_TIMEOUT_MS

  const session = (id: string) => {
    const existing = sessions.get(id)

    if (existing) return existing
    const created: Session = { edited: new Set(), rounds: 0 }

    sessions.set(id, created)

    return created
  }

  const execute = (command: string, env: ReadonlyMap<string, string>, timeoutMs: number) =>
    input
      .run({ command, cwd: input.directory, env: new Map([["KRNL_PROJECT_DIR", input.directory], ...env]), timeoutMs })
      .pipe(Effect.map((outcome): Ran => ({ command, outcome })))

  const beforeTool = (event: ToolEvent) =>
    Effect.gen(function* () {
      const hooks = (input.hooks.before_tool ?? []).filter(
        (hook) => !hook.tools || hook.tools.some((pattern) => matches(pattern, event.tool)),
      )

      for (const hook of hooks) {
        const ran = yield* execute(
          hook.command,
          new Map([
            ["KRNL_TOOL", event.tool],
            ["KRNL_TOOL_INPUT", JSON.stringify(event.input ?? null).slice(0, MAX_INPUT_CHARS)],
            ["KRNL_SESSION_ID", event.sessionID],
          ]),
          hook.timeout_ms ?? HOOK_TIMEOUT_MS,
        )

        if (ran.outcome.status === "blocked") return { block: `Blocked by hook \`${hook.command}\`:\n${ran.outcome.output}` }
      }

      return {}
    })

  const afterEdit = (event: EditEvent) =>
    Effect.gen(function* () {
      const state = session(event.sessionID)

      event.files.forEach((file) => state.edited.add(file))
      const results: Ran[] = []
      const sessionEnv = new Map([["KRNL_SESSION_ID", event.sessionID]])

      for (const hook of input.hooks.after_edit ?? [])
        for (const file of event.files) {
          if (hook.extensions && !hook.extensions.includes(path.extname(file))) continue
          const command = CheckRun.expand(hook.command, new Map([["$FILE", [file]]]))

          results.push(yield* execute(command, new Map([...sessionEnv, ["KRNL_FILE", file]]), hook.timeout_ms ?? HOOK_TIMEOUT_MS))
        }

      if (input.checks.lint && event.files.length > 0) {
        const command = CheckRun.expand(input.checks.lint, new Map([["$FILES", event.files]]))

        results.push(yield* execute(command, sessionEnv, checkTimeout))
      }

      return results
        .filter((ran) => failed(ran) || ran.outcome.status === "unavailable")
        .map(report)
        .join("")
    })

  const prompt = (sessionID: string) => {
    session(sessionID).rounds = 0
  }

  const idle = (sessionID: string) =>
    Effect.gen(function* () {
      const state = sessions.get(sessionID)

      if (!state || state.edited.size === 0 || state.rounds >= retries) return undefined
      const edited = [...state.edited]
      const env = new Map([["KRNL_SESSION_ID", sessionID]])
      const commands: string[] = []

      if (input.checks.lint) commands.push(CheckRun.expand(input.checks.lint, new Map([["$FILES", edited]])))

      if (input.checks.typecheck) commands.push(input.checks.typecheck)

      if (input.checks.test) {
        const tests = input.checks.test.includes("$TESTS") ? input.affectedTests(edited) : undefined

        // `$TESTS` with no linked tests is skipped: an empty list would run the whole suite.
        if (tests === undefined || tests.length > 0)
          commands.push(CheckRun.expand(input.checks.test, new Map([["$TESTS", tests ?? []]])))
      }

      if (input.checks.security) commands.push(CheckRun.expand(input.checks.security, new Map([["$FILES", edited]])))

      const results: Ran[] = []

      for (const command of commands) results.push(yield* execute(command, env, checkTimeout))

      for (const hook of input.hooks.before_done ?? [])
        results.push(yield* execute(hook.command, env, hook.timeout_ms ?? HOOK_TIMEOUT_MS))

      const failures = results.filter(failed)

      if (failures.length === 0) {
        state.edited.clear()
        state.rounds = 0

        return undefined
      }

      state.rounds += 1

      return `Before finishing, these checks failed (round ${state.rounds} of ${retries}). Fix them, then finish:${failures.map(report).join("")}`
    })

  return { beforeTool, afterEdit, prompt, idle }
}

export type Engine = ReturnType<typeof make>
