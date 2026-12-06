import { lspFor } from "@opencode/lsp/registry"
import type { LspConfig } from "@opencode/lsp/servers"
import { Effect, Option } from "effect"
import { Config } from "../../config.js"
import { Location } from "../../location.js"
import path from "node:path"

const MAX_SHOWN = 10

const WAIT_MS = 3000

/**
 * Errors the project's language server reports for a file the agent just changed, as text to append
 * to the tool result. Never delays an edit by more than a few seconds and never fails it: with no
 * server for the language, or one that is not running yet (it is started for next time), it says nothing.
 */
export function diagnosticsFeedback(input: { directory: string; file: string; config?: LspConfig }) {
  return Effect.promise(async () => {
    // Tests assert exact tool output and must not spawn language servers.
    if (process.env.OPENCODE_TEST_HOME !== undefined) return ""
    const file = path.resolve(input.directory, input.file)
    const lsp = lspFor(input.directory, input.config)

    if (!lsp.handles(file)) return ""

    if (!lsp.isRunning(file)) {
      lsp.clientFor(file).catch(() => {})

      return ""
    }

    const diagnostics = await lsp.diagnostics(file, { fromDisk: true, waitMs: WAIT_MS }).catch(() => [])
    const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error")

    if (errors.length === 0) return ""
    const lines = errors.slice(0, MAX_SHOWN).map((error) => `  ${error.line + 1}:${error.character + 1} ${error.message.split("\n")[0]}`)
    const more = errors.length > MAX_SHOWN ? `\n  … and ${errors.length - MAX_SHOWN} more` : ""

    return `\n\nThe language server reports ${errors.length} error${errors.length === 1 ? "" : "s"} in this file now:\n${lines.join("\n")}${more}`
  })
}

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
