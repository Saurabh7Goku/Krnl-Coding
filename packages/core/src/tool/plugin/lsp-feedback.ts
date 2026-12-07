import { lspFor } from "@krnl/lsp/registry"
import type { LspConfig } from "@krnl/lsp/servers"
import { Effect, Option } from "effect"
import { Config } from "../../config.js"
import { Location } from "../../location.js"
import path from "node:path"

const MAX_SHOWN = 10

const WAIT_MS = 3000

/** A server started by this edit loads the project first, so its first report takes longer. */
const FIRST_WAIT_MS = 8000

/** Longest an edit waits for a stopped server to start; past it the edit returns and the server keeps starting. */
const START_MS = 10_000

const testing = () => process.env.KRNL_TEST_HOME !== undefined

/**
 * Errors the project's language server reports for a file the agent just changed, as text to append
 * to the tool result. Never fails an edit: with no server for the language it says nothing. A server
 * that is not running yet is started and waited for (bounded), so even the first edit gets its errors.
 */
export function diagnosticsFeedback(input: { directory: string; file: string; config?: LspConfig }) {
  return Effect.promise(async () => {
    // Tests assert exact tool output and must not spawn language servers.
    if (testing()) return ""
    const file = path.resolve(input.directory, input.file)
    const lsp = lspFor(input.directory, input.config)

    if (!lsp.handles(file)) return ""
    const first = !lsp.isRunning(file)

    if (first) {
      const started = lsp
        .clientFor(file)
        .then((client) => client !== undefined)
        .catch(() => false)
      const late = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), START_MS).unref())

      if (!(await Promise.race([started, late]))) return ""
    }

    const diagnostics = await lsp
      .diagnostics(file, { fromDisk: true, waitMs: first ? FIRST_WAIT_MS : WAIT_MS })
      .catch(() => [])
    const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error")

    if (errors.length === 0) return ""
    const lines = errors.slice(0, MAX_SHOWN).map((error) => `  ${error.line + 1}:${error.character + 1} ${error.message.split("\n")[0]}`)
    const more = errors.length > MAX_SHOWN ? `\n  … and ${errors.length - MAX_SHOWN} more` : ""

    return `\n\nThe language server reports ${errors.length} error${errors.length === 1 ? "" : "s"} in this file now:\n${lines.join("\n")}${more}`
  })
}

/**
 * Starts the language server for a file the agent is looking at, in the background, so that its first edit
 * finds the server ready. Returns at once and never fails.
 */
export function warmLanguageServer(input: { directory: string; file: string; config?: LspConfig }) {
  if (testing()) return
  const file = path.resolve(input.directory, input.file)
  const lsp = lspFor(input.directory, input.config)

  if (lsp.handles(file) && !lsp.isRunning(file)) lsp.clientFor(file).catch(() => {})
}

/** Like makeDiagnosticsFeedback, for warming: the result runs per read. */
export const makeLanguageServerWarmer = Effect.gen(function* () {
  const location = Option.getOrUndefined(yield* Effect.serviceOption(Location.Service))
  const config = Option.getOrUndefined(yield* Effect.serviceOption(Config.Service))

  return (file: string): Effect.Effect<void> => {
    if (!location || !config) return Effect.void

    return config.entries().pipe(
      // SAFETY: Config.LSP.Info decodes to exactly the boolean-or-record shape LspConfig describes.
      Effect.map((entries) => Config.latest(entries, "lsp") as LspConfig | undefined),
      Effect.map((lsp) => warmLanguageServer({ directory: location.project.directory, file, config: lsp })),
      Effect.ignore,
    )
  }
})

/**
 * Binds the location's project and `lsp` config once, at plugin start; the result runs per edit.
 * Hosts without a location or config (some tests) get a no-op.
 */
export const makeDiagnosticsFeedback = Effect.gen(function* () {
  const location = Option.getOrUndefined(yield* Effect.serviceOption(Location.Service))
  const config = Option.getOrUndefined(yield* Effect.serviceOption(Config.Service))

  return (file: string): Effect.Effect<string> => {
    if (!location || !config) return Effect.succeed("")

    return config.entries().pipe(
      // SAFETY: Config.LSP.Info decodes to exactly the boolean-or-record shape LspConfig describes.
      Effect.map((entries) => Config.latest(entries, "lsp") as LspConfig | undefined),
      Effect.flatMap((lsp) => diagnosticsFeedback({ directory: location.project.directory, file, config: lsp })),
    )
  }
})
