import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const root = "/api/lsp"

export const LspServerStatus = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  extensions: Schema.Array(Schema.String),
  command: Schema.String,
  install: Schema.String,
  state: Schema.Literals(["idle", "starting", "running", "missing", "disabled", "failed"]),
  reason: Schema.optional(Schema.String),
}).annotate({ identifier: "LspServerStatus" })

export const LspLocation = Schema.Struct({
  /** Relative to the project when inside it (forward slashes), else absolute. */
  path: Schema.String,
  line: Schema.Number,
  character: Schema.Number,
  endLine: Schema.Number,
  endCharacter: Schema.Number,
}).annotate({ identifier: "LspLocation" })

export const LspCompletionItem = Schema.Struct({
  label: Schema.String,
  kind: Schema.optional(Schema.Number),
  detail: Schema.optional(Schema.String),
  documentation: Schema.optional(Schema.String),
  insertText: Schema.optional(Schema.String),
  sortText: Schema.optional(Schema.String),
  filterText: Schema.optional(Schema.String),
}).annotate({ identifier: "LspCompletionItem" })

export const LspDiagnostic = Schema.Struct({
  line: Schema.Number,
  character: Schema.Number,
  endLine: Schema.Number,
  endCharacter: Schema.Number,
  severity: Schema.Literals(["error", "warning", "info", "hint"]),
  message: Schema.String,
  source: Schema.optional(Schema.String),
}).annotate({ identifier: "LspDiagnostic" })

export const LspSignature = Schema.Struct({
  label: Schema.String,
  documentation: Schema.optional(Schema.String),
  activeParameter: Schema.optional(Schema.Number),
  parameters: Schema.Array(Schema.String),
}).annotate({ identifier: "LspSignature" })

/** A position in a file. `text` is the editor's unsaved buffer; without it the file is read from disk. */
const At = Schema.Struct({
  path: Schema.String,
  line: Schema.Number,
  character: Schema.Number,
  text: Schema.optional(Schema.String),
})

const doc = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({ identifier, summary, description })

const positional = <const Name extends string, S extends Schema.Top>(name: Name, path: string, success: S, summary: string, description: string) =>
  HttpApiEndpoint.post(name, `${root}/${path}`, { query: LocationQuery, payload: At, success, error: InvalidRequestError })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(doc(name, summary, description))

export const LspGroup = HttpApiGroup.make("server.lsp")
  .add(
    HttpApiEndpoint.get("lsp.status", `${root}/status`, {
      query: LocationQuery,
      success: Schema.Struct({ servers: Schema.Array(LspServerStatus) }),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        doc("lsp.status", "Language servers", "Every known language server for the project: running, idle, missing (with how to install it), disabled or failed (with why)."),
      ),
  )
  .add(
    HttpApiEndpoint.post("lsp.sync", `${root}/sync`, {
      query: LocationQuery,
      payload: Schema.Struct({ path: Schema.String, text: Schema.String }),
      success: HttpApiSchema.NoContent,
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("lsp.sync", "Sync buffer", "Send the editor's current text for a file, starting its language server when needed.")),
  )
  .add(positional("lsp.completion", "completion", Schema.Array(LspCompletionItem), "Completions", "Completion items at a position."))
  .add(positional("lsp.hover", "hover", Schema.NullOr(Schema.Struct({ contents: Schema.String })), "Hover", "Hover text (markdown) at a position."))
  .add(positional("lsp.signature", "signature", Schema.NullOr(LspSignature), "Signature help", "The call signature around a position."))
  .add(positional("lsp.definition", "definition", Schema.Array(LspLocation), "Go to definition", "Where the symbol at a position is defined."))
  .add(positional("lsp.references", "references", Schema.Array(LspLocation), "Find references", "Every use of the symbol at a position."))
  .add(
    HttpApiEndpoint.post("lsp.diagnostics", `${root}/diagnostics`, {
      query: LocationQuery,
      payload: Schema.Struct({ path: Schema.String, text: Schema.optional(Schema.String) }),
      success: Schema.Array(LspDiagnostic),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(doc("lsp.diagnostics", "Diagnostics", "Errors and warnings for a file, waiting briefly for the server to publish them.")),
  )
