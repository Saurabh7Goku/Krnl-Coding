import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { LocationQuery, locationQueryOpenApi } from "./location.js"
import { InvalidRequestError } from "../errors.js"

const root = "/api/graph"

const NumberQuery = Schema.NumberFromString

export const GraphSymbol = Schema.Struct({
  id: Schema.Number,
  kind: Schema.String,
  name: Schema.String,
  qualified: Schema.String,
  path: Schema.String,
  start_line: Schema.Number,
  end_line: Schema.Number,
  signature: Schema.String,
}).annotate({ identifier: "GraphSymbol" })

export const GraphEdge = Schema.Struct({
  src: Schema.Number,
  dst: Schema.Number,
  kind: Schema.String,
  confidence: Schema.String,
}).annotate({ identifier: "GraphEdge" })

export const GraphNote = Schema.Struct({
  id: Schema.Number,
  target: Schema.String,
  text: Schema.String,
  author: Schema.String,
  session: Schema.NullOr(Schema.String),
  created: Schema.Number,
  updated: Schema.Number,
  stale: Schema.Boolean,
}).annotate({ identifier: "GraphNote" })

export const GraphStatus = Schema.Struct({
  projectID: Schema.String,
  directory: Schema.String,
  status: Schema.Literals(["idle", "indexing", "ready", "error"]),
  done: Schema.Number,
  total: Schema.Number,
  parsed: Schema.Number,
  message: Schema.optional(Schema.String),
  files: Schema.Number,
  symbols: Schema.Number,
  links: Schema.Number,
  notes: Schema.Number,
  staleNotes: Schema.Number,
  parseErrors: Schema.Number,
  skipped: Schema.Number,
  indexedAt: Schema.Number,
  queries: Schema.Number,
  tokensSaved: Schema.Number,
}).annotate({ identifier: "GraphStatus" })

const Count = Schema.Struct({ kind: Schema.String, count: Schema.Number })

export const GraphHealth = Schema.Struct({
  languages: Schema.Array(Schema.Struct({ grammar: Schema.String, files: Schema.Number })),
  kinds: Schema.Array(Count),
  edgeKinds: Schema.Array(Count),
  skipped: Schema.Array(Schema.Struct({ path: Schema.String, reason: Schema.String })),
  errors: Schema.Array(Schema.Struct({ path: Schema.String, error: Schema.String })),
  exactLinks: Schema.Boolean,
}).annotate({ identifier: "GraphHealth" })

export const GraphView = Schema.Struct({
  nodes: Schema.Array(GraphSymbol),
  edges: Schema.Array(GraphEdge),
  folders: Schema.Array(Schema.Struct({ id: Schema.String, files: Schema.Number, symbols: Schema.Number })),
  folderLinks: Schema.Array(Schema.Struct({ src: Schema.String, dst: Schema.String, weight: Schema.Number })),
}).annotate({ identifier: "GraphView" })

export const GraphNodeDetail = Schema.Struct({
  symbol: GraphSymbol,
  callers: Schema.Array(GraphSymbol),
  callees: Schema.Array(GraphSymbol),
  impactFiles: Schema.Array(Schema.String),
  tests: Schema.Array(Schema.String),
  notes: Schema.Array(GraphNote),
}).annotate({ identifier: "GraphNodeDetail" })

export const GraphMap = Schema.Struct({
  text: Schema.String,
  files: Schema.Array(Schema.Struct({ path: Schema.String, rank: Schema.Number })),
}).annotate({ identifier: "GraphMap" })

const doc = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({ identifier, summary, description })

export const GraphGroup = HttpApiGroup.make("server.graph")
  .add(
    HttpApiEndpoint.get("graph.status", `${root}/status`, { query: LocationQuery, success: GraphStatus })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        doc(
          "graph.status",
          "Code graph status",
          "Indexing progress and size of the location's project code graph. Opens the graph and starts indexing on first use.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("graph.reindex", `${root}/reindex`, { query: LocationQuery, success: HttpApiSchema.NoContent })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("graph.reindex", "Re-index code graph", "Re-check every file of the project and re-parse those that changed.")),
  )
  .add(
    HttpApiEndpoint.get("graph.search", `${root}/search`, {
      query: Schema.Struct({
        ...LocationQuery.fields,
        q: Schema.String,
        kind: Schema.optional(Schema.String),
        limit: Schema.optional(NumberQuery),
      }),
      success: Schema.Array(GraphSymbol),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("graph.search", "Search code graph", "Find symbols and files by name, prefix or part of a name.")),
  )
  .add(
    HttpApiEndpoint.get("graph.view", `${root}/view`, {
      query: Schema.Struct({
        ...LocationQuery.fields,
        focus: Schema.optional(Schema.String),
        depth: Schema.optional(NumberQuery),
        limit: Schema.optional(NumberQuery),
      }),
      success: GraphView,
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        doc(
          "graph.view",
          "Code graph view",
          "Without focus, the project's folders and the links between them. With focus (a node id or target), the nodes and links within depth hops of it.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("graph.node", `${root}/node`, {
      query: Schema.Struct({ ...LocationQuery.fields, id: NumberQuery }),
      success: GraphNodeDetail,
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("graph.node", "Code graph node", "One node with its callers, callees, impact, tests and notes.")),
  )
  .add(
    HttpApiEndpoint.get("graph.map", `${root}/map`, {
      query: Schema.Struct({ ...LocationQuery.fields, budget: Schema.optional(NumberQuery) }),
      success: GraphMap,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("graph.map", "Project map", "The ranked overview the agent gets at session start, with file ranks.")),
  )
  .add(
    HttpApiEndpoint.get("graph.health", `${root}/health`, { query: LocationQuery, success: GraphHealth })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("graph.health", "Index health", "Languages indexed, files skipped and why, and parse errors.")),
  )
  .add(
    HttpApiEndpoint.get("graph.notes", `${root}/notes`, {
      query: Schema.Struct({
        ...LocationQuery.fields,
        q: Schema.optional(Schema.String),
        target: Schema.optional(Schema.String),
        stale: Schema.optional(Schema.Literals(["true", "false"])),
      }),
      success: Schema.Array(GraphNote),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("graph.notes", "List notes", "The project's notes, newest first, optionally searched or only stale ones.")),
  )
  .add(
    HttpApiEndpoint.post("graph.note.add", `${root}/notes`, {
      query: LocationQuery,
      payload: Schema.Struct({ target: Schema.String, text: Schema.String }),
      success: Schema.Struct({ id: Schema.Number }),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("graph.note.add", "Add note", "Attach a note written by the user to a symbol, a file, or the project.")),
  )
  .add(
    HttpApiEndpoint.patch("graph.note.update", `${root}/notes/:noteID`, {
      params: { noteID: NumberQuery },
      query: LocationQuery,
      payload: Schema.Struct({ text: Schema.String }),
      success: HttpApiSchema.NoContent,
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("graph.note.update", "Update note", "Replace a note's text; it is no longer stale.")),
  )
  .add(
    HttpApiEndpoint.delete("graph.note.delete", `${root}/notes/:noteID`, {
      params: { noteID: NumberQuery },
      query: LocationQuery,
      success: HttpApiSchema.NoContent,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("graph.note.delete", "Delete note", "Delete a note.")),
  )
  .annotateMerge(OpenApi.annotations({ title: "graph", description: "Krnl code graph and notes memory." }))
