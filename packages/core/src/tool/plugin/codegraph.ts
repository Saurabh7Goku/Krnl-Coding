export * as CodeGraphTool from "./codegraph.js"

import { ToolFailure } from "@krnl/ai/effect"
import {
  formatAmbiguous,
  formatImpact,
  formatNotes,
  formatOutline,
  formatSymbols,
  formatWalk,
  symbolLine,
} from "@krnl/codegraph/format"
import type { Symbol } from "@krnl/codegraph/query"
import { graphFor, recordUsage, type GraphEntry } from "@krnl/codegraph/registry"
import type { Context } from "@krnl/plugin/effect/plugin"
import { Global } from "@krnl/util/global"
import { lspFor } from "@krnl/lsp/registry"
import { referenceFinder } from "@krnl/lsp/references"
import type { LspConfig } from "@krnl/lsp/servers"
import { Effect, Option, Schema } from "effect"
import { Config } from "../../config.js"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { Location } from "../../location.js"
import { Permission } from "../../permission.js"
import { toolFailure } from "../runtime.js"

const Kind = Schema.Literals(["file", "class", "interface", "type", "function", "method"])

const Depth = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))

const Target = Schema.String.annotate({
  description:
    "The symbol or file: `path#Qualified.name` (exact), `path:line`, a project-relative file path, or a bare name.",
})

/** What the agent is told about the graph tools as a whole, in each tool's description. */
const GUIDE =
  "Krnl's code graph indexes this project's symbols and links (calls, imports, inheritance, tests). Use it to locate code instead of grep; use code_snippet to read exactly one symbol. Links are matched by name; code_callers confirms them with the project's language server when one is installed and marks the rest (by name). Dynamic calls can be missed: fall back to grep for literal strings, config values and non-code files. Paths are relative to the project root."

const failure = (message: string) => new ToolFailure({ message })

/** Shared by every graph tool: finds the project's graph, checks read permission, and reports progress honestly. */
function createRunner(input: { location: Location.Interface; permission: Permission.Interface }) {
  const project = () => ({ id: input.location.project.id, directory: input.location.project.directory })

  const graph = () => graphFor(project(), { dataDir: Global.Path.data })

  const authorize = (name: string, resources: string[], context: Parameters<typeof Permission.invocation>[0]) =>
    input.permission.assert({
      action: "read",
      resources: resources.length > 0 ? resources : [input.location.project.directory],
      save: ["*"],
      metadata: { tool: name },
      ...Permission.invocation(context),
    }).pipe(Effect.mapError(toolFailure(`Permission check for ${name} failed`)))

  /** Undefined when the graph can answer; else why not, so the agent falls back to grep. */
  const unavailable = (entry: GraphEntry) => {
    const state = entry.indexer.state()

    if (state.status === "error") return `The code graph is unavailable: ${state.message}. Use grep and glob instead.`

    if (entry.queries.stats().files > 0) return undefined

    return `The code graph is still indexing (${state.done}/${state.total} files). Use grep and glob until it is ready.`
  }

  const resolve = (entry: GraphEntry, target: string) => {
    const found = entry.queries.lookup(target)

    if (found.length === 0)
      return Effect.fail(failure(`No symbol or file matches "${target}". Try code_find with part of the name.`))

    if (found.length > 1) return Effect.fail(failure(formatAmbiguous(target, found)))

    return Effect.succeed(found)
  }

  const respond = (entry: GraphEntry, text: string) => {
    recordUsage(entry, text)

    return { output: text, content: text, metadata: { project: entry.project.id } }
  }

  return { graph, authorize, unavailable, resolve, respond, project }
}

type Runner = ReturnType<typeof createRunner>

/** Runs a graph query, or tells the agent why the graph can't answer yet. */
const withGraph = <A>(runner: Runner, body: (entry: GraphEntry) => Effect.Effect<string, ToolFailure, A>) =>
  Effect.gen(function* () {
    const entry = runner.graph()
    const reason = runner.unavailable(entry)

    if (reason) return runner.respond(entry, reason)

    return runner.respond(entry, yield* body(entry))
  })

const readLines = (entry: GraphEntry, symbol: Symbol, context: number) =>
  Effect.tryPromise({
    try: async () => {
      const text = await readFile(path.join(entry.project.directory, symbol.path), "utf8")
      const lines = text.split("\n")
      const start = Math.max(1, symbol.start_line - context)
      const end = Math.min(lines.length, symbol.end_line + context)

      return lines
        .slice(start - 1, end)
        .map((line, index) => `${String(start + index).padStart(5)}  ${line}`)
        .join("\n")
    },
    catch: () => failure(`Could not read ${symbol.path}.`),
  })

/** Notes attached to the given symbols and their files, appended to results that show code. */
const notesFor = (entry: GraphEntry, symbols: readonly Symbol[]) => {
  const targets = [
    ...new Set(symbols.flatMap((symbol) => [symbol.path, ...(symbol.kind === "file" ? [] : [`${symbol.path}#${symbol.qualified}`])])),
  ]
  const notes = entry.queries.notesFor(targets)

  return notes.length === 0 ? "" : `\n\nNotes:\n${formatNotes(notes)}`
}

export const Plugin = {
  id: "krnl.tool.codegraph",
  effect: Effect.fn("CodeGraphTool.Plugin")(function* (ctx: Context) {
    const location = yield* Location.Service
    const permission = yield* Permission.Service
    const runner = createRunner({ location, permission })
    const config = Option.getOrUndefined(yield* Effect.serviceOption(Config.Service))

    /** The project's language server corrects name-based caller links before they are listed; never fails the tool. */
    const confirmCallers = (entry: GraphEntry, ids: readonly number[]) =>
      (config ? config.entries() : Effect.succeed([])).pipe(
        // SAFETY: Config.LSP.Info decodes to exactly the boolean-or-record shape LspConfig describes.
        Effect.map((entries) => Config.latest(entries, "lsp") as LspConfig | undefined),
        Effect.flatMap((lsp) =>
          Effect.promise(() =>
            entry.confirmCallers(ids, referenceFinder(lspFor(entry.project.directory, lsp), entry.project.directory)),
          ),
        ),
        Effect.ignore,
      )

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name: "code_find",
          options: { codemode: false },
          description: `Find symbols (classes, functions, methods, types) or files by name, prefix or part of a name. Returns kind, qualified name, path:line range and signature. ${GUIDE}`,
          input: Schema.Struct({
            query: Schema.String.annotate({ description: "A name or part of one, e.g. `createUser` or `user repo`." }),
            kind: Schema.optionalKey(Kind).annotate({ description: "Only this kind of symbol." }),
            limit: Schema.optionalKey(Schema.Int).annotate({ description: "Most results to return (default 20)." }),
          }),
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* runner.authorize("code_find", [], context)

              return yield* withGraph(runner, (entry) =>
                Effect.succeed(
                  formatSymbols(
                    entry.queries.find({ query: input.query, kind: input.kind, limit: Math.min(input.limit ?? 20, 100) }),
                    `No symbols match "${input.query}".`,
                  ),
                ),
              )
            }),
        })

        for (const direction of ["callers", "callees"] as const)
          editor.add({
            name: `code_${direction}`,
            options: { codemode: false },
            description:
              direction === "callers"
                ? `List the functions and methods that call a symbol, optionally several hops up. ${GUIDE}`
                : `List the functions and methods a symbol calls, optionally several hops down. ${GUIDE}`,
            input: Schema.Struct({
              target: Target,
              depth: Schema.optionalKey(Depth).annotate({ description: "Hops to follow, 1-4 (default 1)." }),
            }),
            output: Schema.String,
            execute: (input, context) =>
              Effect.gen(function* () {
                yield* runner.authorize(`code_${direction}`, [input.target], context)

                return yield* withGraph(runner, (entry) =>
                  Effect.gen(function* () {
                    const start = yield* runner.resolve(entry, input.target)
                    const ids = start.map((symbol) => symbol.id)

                    if (direction === "callers") yield* confirmCallers(entry, ids)
                    const walked =
                      direction === "callers"
                        ? entry.queries.callers(ids, input.depth ?? 1)
                        : entry.queries.callees(ids, input.depth ?? 1)

                    return `${start.map(symbolLine).join("\n")}\n${formatWalk(start, walked, direction)}`
                  }),
                )
              }),
          })

        editor.add({
          name: "code_impact",
          options: { codemode: false },
          description: `What may break if a symbol or file changes: dependent symbols and files through calls, imports, inheritance and types, and the tests that cover them. ${GUIDE}`,
          input: Schema.Struct({ target: Target }),
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* runner.authorize("code_impact", [input.target], context)

              return yield* withGraph(runner, (entry) =>
                Effect.gen(function* () {
                  const start = yield* runner.resolve(entry, input.target)

                  return formatImpact(start, entry.queries.impact(start.map((symbol) => symbol.id)))
                }),
              )
            }),
        })

        editor.add({
          name: "code_outline",
          options: { codemode: false },
          description: `The symbols in one file with their line ranges and signatures, nested, without bodies. Cheaper than reading the file. ${GUIDE}`,
          input: Schema.Struct({ path: Schema.String.annotate({ description: "Project-relative file path." }) }),
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* runner.authorize("code_outline", [input.path], context)

              return yield* withGraph(runner, (entry) => {
                const file = input.path.replaceAll("\\", "/").replace(/^\.\//, "")
                const symbols = entry.queries.outline(file)
                const fileNode = entry.queries.lookup(file)

                return Effect.succeed(formatOutline(file, symbols) + notesFor(entry, fileNode))
              })
            }),
        })

        editor.add({
          name: "code_snippet",
          options: { codemode: false },
          description: `The exact source lines of one symbol (with line numbers), plus any notes attached to it. Use after code_find instead of reading a whole file. ${GUIDE}`,
          input: Schema.Struct({
            target: Target,
            context: Schema.optionalKey(Schema.Int).annotate({ description: "Extra lines before and after (default 0)." }),
          }),
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* runner.authorize("code_snippet", [input.target], context)

              return yield* withGraph(runner, (entry) =>
                Effect.gen(function* () {
                  const [symbol] = yield* runner.resolve(entry, input.target)

                  if (symbol.kind === "file" && symbol.end_line > 400)
                    return yield* Effect.fail(
                      failure(`${symbol.path} has ${symbol.end_line} lines. Use code_outline, then code_snippet on one symbol.`),
                    )

                  const lines = yield* readLines(entry, symbol, Math.min(Math.max(input.context ?? 0, 0), 30))

                  return `${symbolLine(symbol)}\n${lines}${notesFor(entry, [symbol])}`
                }),
              )
            }),
        })

        editor.add({
          name: "code_map",
          options: { codemode: false },
          description: `A ranked overview of the project: the most depended-on files and their main symbols, within a token budget. Pass files you care about as focus to rank their neighbourhood first. ${GUIDE}`,
          input: Schema.Struct({
            budget: Schema.optionalKey(Schema.Int).annotate({ description: "Approximate tokens to use (default 1500, max 6000)." }),
            focus: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
              description: "Project-relative files to centre the map on.",
            }),
          }),
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* runner.authorize("code_map", [], context)

              return yield* withGraph(runner, (entry) =>
                Effect.succeed(
                  entry.queries.map({
                    budget: Math.min(Math.max(input.budget ?? 1500, 200), 6000),
                    focus: input.focus?.map((file) => file.replaceAll("\\", "/")),
                  }) || "The project has no indexed source files.",
                ),
              )
            }),
        })

        editor.add({
          name: "note_add",
          options: { codemode: false },
          description:
            "Remember something about this project for later sessions: a decision, a gotcha, or a preference the user stated. Attach it to a symbol (`path#Qualified`), a file, or leave target empty for the whole project. Keep notes short and factual; never store secrets.",
          input: Schema.Struct({
            text: Schema.String.annotate({ description: "The note, one to three sentences." }),
            target: Schema.optionalKey(Schema.String).annotate({
              description: "`path#Qualified.name`, a project-relative file, or empty for the project.",
            }),
          }),
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* runner.authorize("note_add", [], context)
              const entry = runner.graph()
              const text = input.text.trim()

              if (!text) return yield* Effect.fail(failure("A note needs text."))
              const target = (input.target ?? "").trim().replaceAll("\\", "/")

              if (target && entry.queries.lookup(target).length !== 1 && !target.includes("#"))
                return yield* Effect.fail(failure(`"${target}" is not one symbol or file. Use code_find to get its exact target.`))

              const id = entry.queries.addNote({ target, text, author: "agent", session: context.sessionID })

              return runner.respond(entry, `Saved note #${id} on ${target || "the project"}.`)
            }),
        })

        editor.add({
          name: "note_search",
          options: { codemode: false },
          description:
            "Search this project's notes (decisions, gotchas, preferences recorded earlier) by text, or list the notes on a symbol or file. Notes marked possibly stale were written before the code changed.",
          input: Schema.Struct({
            query: Schema.optionalKey(Schema.String).annotate({ description: "Words to search for." }),
            target: Schema.optionalKey(Schema.String).annotate({ description: "Only notes on this symbol or file." }),
          }),
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* runner.authorize("note_search", [], context)
              const entry = runner.graph()
              const notes = entry.queries.searchNotes({ query: input.query, target: input.target, limit: 30 })

              return runner.respond(entry, formatNotes(notes, "No matching notes."))
            }),
        })
      })
      .pipe(Effect.orDie)
  }),
}
