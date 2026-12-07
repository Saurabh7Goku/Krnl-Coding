export * as CheckRun from "./run.js"

import { Effect } from "effect"
import { ChildProcess } from "effect/process"
import { randomUUID } from "node:crypto"
import { rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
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

/** Turns one path into one literal shell argument. */
export type Quote = (file: string) => string

const MAX_LINES = 60
const MAX_CHARS = 4_000
// Lines kept from the start of long output; the rest of the budget goes to its end, where runners print totals.
const HEAD_LINES = 10
// Large enough to hold a whole test run, so its last lines (the failures and totals) are still captured.
const MAX_CAPTURE_BYTES = 8 * 1024 * 1024

/** The arguments that make `shellPath` run `command` as one command line; the same ones the shell tool uses. */
export function shellArgv(shellPath: string, command: string): readonly string[] {
  return ShellSelect.args(shellPath, isPowerShell(shellPath) ? keepExitCode(command) : command)
}

function baseName(shellPath: string) {
  return shellPath.split(/[\\/]/).at(-1) ?? ""
}

function isPowerShell(shellPath: string) {
  return /^(powershell|pwsh)(\.exe)?$/i.test(baseName(shellPath))
}

function isCmd(shellPath: string) {
  return /^cmd(\.exe)?$/i.test(baseName(shellPath))
}

// `powershell -Command` exits 1 for any failure; hooks need the program's own code (2 blocks a tool call).
function keepExitCode(command: string) {
  return `${command}\n$krnlOk = $?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $krnlOk) { exit 1 }`
}

/** For display only: a path quoted when it contains whitespace. Not safe to run; use `quoterFor`. */
export function quotePath(file: string) {
  return /\s/.test(file) ? `"${file}"` : file
}

/** Quotes a path as one literal argument for `shellPath`, so `$`, `(`, `;` and quotes in file names run nothing. */
export function quoterFor(shellPath: string): Quote {
  if (isPowerShell(shellPath)) return (file) => `'${file.replaceAll("'", "''")}'`
  // cmd commands run from a batch file (see `runnable`), where `%%` is a literal `%`. Windows names cannot hold `"`.
  if (isCmd(shellPath)) return (file) => `"${file.replaceAll("%", "%%")}"`
  return (file) => `'${file.replaceAll("'", `'\\''`)}'`
}

/** Replaces `$FILE`, `$FILES` and `$TESTS` with their paths, each quoted, space-separated. */
export function expand(command: string, tokens: ReadonlyMap<string, readonly string[]>, quote: Quote = quotePath) {
  // Longest token first, so `$FILES` is not read as `$FILE` followed by `S`.
  return [...tokens.keys()]
    .sort((a, b) => b.length - a.length)
    .reduce((text, token) => text.split(token).join((tokens.get(token) ?? []).map(quote).join(" ")), command)
}

/** The output the agent sees: no color codes, no repeated lines, at most 60 lines and 4,000 characters, start and end. */
export function summarize(text: string) {
  const lines = text
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line, index, all) => index === 0 || line !== all[index - 1])

  while (lines.length > 0 && lines.at(-1) === "") lines.pop()
  if (lines.length <= MAX_LINES && size(lines) <= MAX_CHARS + 1) return lines.join("\n")

  const head = take(lines.slice(0, HEAD_LINES), HEAD_LINES, MAX_CHARS / 4)
  const tail = take(lines.slice(head.length).reverse(), MAX_LINES - head.length, MAX_CHARS - size(head)).reverse()
  const omitted = lines.length - head.length - tail.length

  return [...head, `… (${omitted} more lines)`, ...tail].join("\n")
}

function size(lines: readonly string[]) {
  return lines.reduce((total, line) => total + line.length + 1, 0)
}

// Whole lines from the front of `lines`, within both limits; a first line too long on its own is cut instead.
function take(lines: readonly string[], count: number, chars: number) {
  const kept: string[] = []
  let used = 0

  for (const line of lines) {
    if (kept.length >= count || used + line.length > chars) break
    kept.push(line)
    used += line.length + 1
  }

  if (kept.length === 0 && lines.length > 0) kept.push((lines[0] ?? "").slice(0, chars))
  return kept
}

// Node escapes `"` as `\"` on the command line and cmd.exe never undoes it, so cmd runs a batch file instead.
const runnable = (shell: string, command: string) =>
  isCmd(shell)
    ? Effect.acquireRelease(
        Effect.promise(async () => {
          const file = path.join(tmpdir(), `krnl-check-${randomUUID()}.cmd`)
          await writeFile(file, `@echo off\r\n${command}\r\nexit /b %ERRORLEVEL%\r\n`)
          return file
        }),
        (file) => Effect.promise(() => rm(file, { force: true })),
      ).pipe(Effect.map((file): readonly string[] => ["/d", "/c", file]))
    : Effect.succeed(shellArgv(shell, command))

/** A Runner that uses the configured shell (PowerShell, cmd, Git Bash…), resolved for each command. */
export const makeRunner = Effect.gen(function* () {
  const processes = yield* AppProcess.Service
  const select = yield* ShellSelect.Service

  const runner: Runner = (input) =>
    Effect.gen(function* () {
      const shell = yield* select.resolve({ priority: "config" })
      const args = yield* runnable(shell, input.command)
      const result = yield* processes.run(
        ChildProcess.make(shell, [...args], {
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
      Effect.scoped,
      Effect.catchCause((cause) =>
        Effect.logWarning("check command could not run", { command: input.command, cause }).pipe(
          Effect.as({ status: "unavailable", output: "could not run (failed to start or timed out)" } satisfies Outcome),
        ),
      ),
    )

  return runner
})
