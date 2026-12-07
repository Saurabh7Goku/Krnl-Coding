import { graphFor, estimatedTokensSaved, type GraphEntry } from "@krnl/codegraph/registry"
import type { Symbol } from "@krnl/codegraph/query"
import type { NoteRow } from "@krnl/codegraph/store"
import { Config } from "@krnl/core/config"
import { Location } from "@krnl/core/location"
import { lspFor } from "@krnl/lsp/registry"
import { referenceFinder } from "@krnl/lsp/references"
import type { LspConfig } from "@krnl/lsp/servers"
import { InvalidRequestError } from "@krnl/protocol/errors"
import { Global } from "@krnl/util/global"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

/** The current location's project graph, opened (and indexing) on first use. */
const graph = Effect.gen(function* () {
  const location = yield* Location.Service

  return graphFor({ id: location.project.id, directory: location.project.directory }, { dataDir: Global.Path.data })
})

/**
 * How long the viewer waits for the language server before showing name-matched links. A server that is still
 * loading the project (seconds, the first time) keeps checking in the background; the next open shows the result.
 */
const VIEWER_WAIT_MS = 2500

/** Lets the project's language server confirm or correct the callers of `ids` before they are shown. Never fails. */
const confirmCallers = (entry: GraphEntry, ids: readonly number[]) =>
  Effect.gen(function* () {
    const config = yield* Config.Service
    // SAFETY: Config.LSP.Info decodes to exactly the boolean-or-record shape LspConfig describes.
    const lsp = Config.latest(yield* config.entries(), "lsp") as LspConfig | undefined
    const root = entry.project.directory

    yield* Effect.promise(() =>
      Promise.race([
        entry.confirmCallers(ids, referenceFinder(lspFor(root, lsp), root)).catch(() => []),
        new Promise((resolve) => setTimeout(resolve, VIEWER_WAIT_MS).unref()),
      ]),
    )
  }).pipe(Effect.ignore)

/** Whether any enabled language server is installed, so caller links can be confirmed. */
const exactLinksAvailable = Effect.gen(function* () {
  const location = yield* Location.Service
  const config = yield* Config.Service
  // SAFETY: Config.LSP.Info decodes to exactly the boolean-or-record shape LspConfig describes.
  const lsp = Config.latest(yield* config.entries(), "lsp") as LspConfig | undefined

  return lspFor(location.project.directory, lsp)
    .status()
    .some((server) => server.state !== "missing" && server.state !== "disabled")
}).pipe(Effect.orElseSucceed(() => false))

const symbol = (value: Symbol) => ({
  id: value.id,
  kind: value.kind,
  name: value.name,
  qualified: value.qualified,
  path: value.path,
  start_line: value.start_line,
  end_line: value.end_line,
  signature: value.signature,
})

const note = (value: NoteRow) => ({ ...value, stale: value.stale === 1 })

const invalid = (message: string, field?: string) => new InvalidRequestError({ message, field })

/** A node by id, or by the targets the agent tools accept (`path#Qualified`, `path:line`, a path, a name). */
const resolveFocus = (entry: GraphEntry, focus: string) => {
  const id = Number(focus)

  if (Number.isInteger(id) && id > 0) return entry.queries.nodeById(id) ? [id] : []

  return entry.queries.lookup(focus).map((found) => found.id)
}

export const GraphHandler = HttpApiBuilder.group(Api, "server.graph", (handlers) =>
  handlers
    .handle("graph.status", () =>
      Effect.gen(function* () {
        const entry = yield* graph
        const state = entry.indexer.state()
        const stats = entry.queries.stats()

        return {
          projectID: entry.project.id,
          directory: entry.project.directory,
          status: state.status,
          done: state.done,
          total: state.total,
          parsed: state.parsed,
          ...(state.message ? { message: state.message } : {}),
          files: stats.files,
          symbols: stats.symbols,
          links: stats.links,
          notes: stats.notes,
          staleNotes: stats.staleNotes,
          parseErrors: stats.parseErrors,
          skipped: stats.skipped,
          indexedAt: stats.indexedAt,
          queries: entry.usage.queries,
          tokensSaved: estimatedTokensSaved(entry.usage),
        }
      }),
    )
    .handle("graph.reindex", () =>
      Effect.gen(function* () {
        const entry = yield* graph
        void entry.indexer.sync()
      }),
    )
    .handle("graph.search", (ctx) =>
      Effect.gen(function* () {
        const entry = yield* graph
        const kinds = ["file", "class", "interface", "type", "function", "method"] as const
        const kind = kinds.find((value) => value === ctx.query.kind)

        return entry.queries.find({ query: ctx.query.q, kind, limit: Math.min(ctx.query.limit ?? 30, 200) }).map(symbol)
      }),
    )
    .handle("graph.view", (ctx) =>
      Effect.gen(function* () {
        const entry = yield* graph
        const depth = Math.min(Math.max(ctx.query.depth ?? 1, 1), 4)
        const limit = Math.min(Math.max(ctx.query.limit ?? 300, 20), 2000)

        if (!ctx.query.focus) {
          const overview = entry.queries.folders(2)

          return { nodes: [], edges: [], folders: overview.folders, folderLinks: overview.links }
        }

        const ids = resolveFocus(entry, ctx.query.focus)

        if (ids.length === 0) return yield* Effect.fail(invalid(`Nothing in the graph matches "${ctx.query.focus}"`, "focus"))
        yield* confirmCallers(entry, ids)
        const view = entry.queries.neighbourhood(ids.slice(0, 5), depth, limit)

        return {
          nodes: view.nodes.map(symbol),
          edges: view.edges.map((edge) => ({ src: edge.src, dst: edge.dst, kind: edge.kind, confidence: edge.confidence })),
          folders: [],
          folderLinks: [],
        }
      }),
    )
    .handle("graph.node", (ctx) =>
      Effect.gen(function* () {
        const entry = yield* graph
        const found = entry.queries.nodeById(ctx.query.id)

        if (!found) return yield* Effect.fail(invalid(`No node ${ctx.query.id}`, "id"))

        if (found.kind !== "file") yield* confirmCallers(entry, [found.id])
        const impact = entry.queries.impact([found.id], 3)
        const targets = found.kind === "file" ? [found.path] : [`${found.path}#${found.qualified}`, found.path]

        return {
          symbol: symbol(found),
          callers: entry.queries.callers([found.id]).map((walked) => symbol(walked.symbol)),
          callees: entry.queries.callees([found.id]).map((walked) => symbol(walked.symbol)),
          impactFiles: impact.files,
          tests: impact.tests,
          notes: entry.queries.notesFor(targets).map(note),
        }
      }),
    )
    .handle("graph.map", (ctx) =>
      Effect.gen(function* () {
        const entry = yield* graph

        return {
          text: entry.queries.map({ budget: Math.min(Math.max(ctx.query.budget ?? 1500, 200), 8000) }),
          files: entry.queries
            .rankFiles()
            .slice(0, 200)
            .map((file) => ({ path: file.path, rank: file.rank })),
        }
      }),
    )
    .handle("graph.health", () =>
      Effect.gen(function* () {
        const entry = yield* graph
        const stats = entry.queries.stats()

        return {
          languages: stats.languages,
          kinds: stats.kinds,
          edgeKinds: stats.edgeKinds,
          skipped: entry.queries.skipped(),
          errors: entry.queries.errors(),
          // Caller links are confirmed when some installed language server can answer for this project's files.
          exactLinks: yield* exactLinksAvailable,
        }
      }),
    )
    .handle("graph.notes", (ctx) =>
      Effect.gen(function* () {
        const entry = yield* graph

        return entry.queries
          .searchNotes({ query: ctx.query.q, target: ctx.query.target, staleOnly: ctx.query.stale === "true", limit: 500 })
          .map(note)
      }),
    )
    .handle("graph.note.add", (ctx) =>
      Effect.gen(function* () {
        const entry = yield* graph
        const text = ctx.payload.text.trim()

        if (!text) return yield* Effect.fail(invalid("A note needs text", "text"))

        return { id: entry.queries.addNote({ target: ctx.payload.target, text, author: "user" }) }
      }),
    )
    .handle("graph.note.update", (ctx) =>
      Effect.gen(function* () {
        const entry = yield* graph
        const text = ctx.payload.text.trim()

        if (!text) return yield* Effect.fail(invalid("A note needs text", "text"))

        if (!entry.queries.updateNote(ctx.params.noteID, text))
          return yield* Effect.fail(invalid(`No note ${ctx.params.noteID}`, "noteID"))
      }),
    )
    .handle("graph.note.delete", (ctx) =>
      Effect.gen(function* () {
        const entry = yield* graph
        entry.queries.deleteNote(ctx.params.noteID)
      }),
    ),
)
