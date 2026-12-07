export * as CheckRun from "./run.js"

import { Effect } from "effect"
import { ChildProcess } from "effect/process"
import { AppProcess } from "@krnl/util/process"
import { ShellSelect } from "../shell/select.js"

/** How one hook or check command ended. `blocked` is exit code 2; `unavailable` means it could not start or timed out. */
export type Outcome = {
  readonly status: "passed" | "failed" | "blocked" | "unavailable"
  readonly exitCode?: number
  readonly output: string
}

export type RunInput = {
  readonly command: string
  readonly cwd: string
  readonly env: ReadonlyMap<string, string>
  readonly timeoutMs: number
}

/** Runs one command. Never fails: every problem is an Outcome. */
export type Runner = (input: RunInput) => Effect.Effect<Outcome>

const MAX_LINES = 60
const MAX_CHARS = 4_000
// Enough for any summary; a test run printing far more is cut here instead of held whole.
const MAX_CAPTURE_BYTES = 256 * 1024

/** The arguments that make `shellPath` run `command` as one command line; the same ones the shell tool uses. */
export function shellArgv(shellPath: string, command: string): readonly string[] {
  return ShellSelect.args(shellPath, isPowerShell(shellPath) ? keepExitCode(command) : command)
}

function isPowerShell(shellPath: string) {
  return /^(powershell|pwsh)(\.exe)?$/i.test(shellPath.split(/[\\/]/).at(-1) ?? "")
}

// `powershell -Command` exits 1 for any failure; hooks need the program's own code (2 blocks a tool call).
function keepExitCode(command: string) {
  return `${command}\n$krnlOk = $?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $krnlOk) { exit 1 }`
}

/** A path as one shell argument: quoted only when it contains whitespace. */
export function quotePath(file: string) {
  return /\s/.test(file) ? `"${file}"` : file
}

/** Replaces `$FILE`, `$FILES` and `$TESTS` with their paths, each quoted, space-separated. */
export function expand(command: string, tokens: ReadonlyMap<string, readonly string[]>) {
  // Longest token first, so `$FILES` is not read as `$FILE` followed by `S`.
  return [...tokens.keys()]
    .sort((a, b) => b.length - a.length)
    .reduce((text, token) => text.split(token).join((tokens.get(token) ?? []).map(quotePath).join(" ")), command)
}

/** The output the agent sees: no color codes, no repeated lines, at most 60 lines and 4,000 characters. */
export function summarize(text: string) {
  const lines = text
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line, index, all) => index === 0 || line !== all[index - 1])

  while (lines.length > 0 && lines.at(-1) === "") lines.pop()
  const kept: string[] = []
  let size = 0

  for (const line of lines) {
    if (kept.length >= MAX_LINES || size + line.length > MAX_CHARS) break
    kept.push(line)
    size += line.length + 1
  }

  if (kept.length === 0 && lines.length > 0) kept.push((lines[0] ?? "").slice(0, MAX_CHARS))
  const rest = lines.length - kept.length

  return rest > 0 ? `${kept.join("\n")}\n… (${rest} more lines)` : kept.join("\n")
}

/** A Runner that uses the configured shell (PowerShell, cmd, Git Bash…), resolved for each command. */
export const makeRunner = Effect.gen(function* () {
  const processes = yield* AppProcess.Service
  const select = yield* ShellSelect.Service

  const runner: Runner = (input) =>
    Effect.gen(function* () {
      const shell = yield* select.resolve({ priority: "config" })
      const result = yield* processes.run(
        ChildProcess.make(shell, [...shellArgv(shell, input.command)], {
          cwd: input.cwd,
          env: Object.fromEntries(input.env),
          extendEnv: true,
          stdin: "ignore",
        }),
        { combineOutput: true, maxOutputBytes: MAX_CAPTURE_BYTES, timeout: input.timeoutMs },
      )
      const raw = (result.output ?? Buffer.concat([result.stdout, result.stderr])).toString("utf8")
      const status = result.exitCode === 0 ? "passed" : result.exitCode === 2 ? "blocked" : "failed"

      return { status, exitCode: result.exitCode, output: summarize(raw) } satisfies Outcome
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("check command could not run", { command: input.command, cause }).pipe(
          Effect.as({ status: "unavailable", output: "could not run (failed to start or timed out)" } satisfies Outcome),
        ),
      ),
    )

  return runner
})
