export * as PreviewHost from "./preview-host.js"

import { Context, Schema, type Effect } from "effect"

/** A dev server of the project: started by Krnl, or found already listening on its port. */
export type Server = {
  readonly name: string
  readonly url: string
  readonly port: number
  readonly command: string
  readonly startedByKrnl: boolean
}

export class PreviewError extends Schema.TaggedError<PreviewError>("PreviewError")("PreviewError", {
  message: Schema.String,
  /** The server's last output lines, when it failed to start. */
  logs: Schema.optional(Schema.String),
}) {}

/** Starts, lists and stops the project's dev servers. The server implements it; the browser plugin only calls it. */
export interface Interface {
  /** Which server `start(name)` would use and the command it would run, without running it (for permission checks). */
  readonly resolve: (
    name?: string,
  ) => Effect.Effect<{ readonly name: string; readonly command: string; readonly port: number; readonly url: string }, PreviewError>
  /** The named server, else the first configured one, else the detected one. Reuses a running server. */
  readonly start: (name?: string) => Effect.Effect<Server & { readonly reused: boolean }, PreviewError>
  readonly list: () => Effect.Effect<readonly Server[]>
  /** The server's last `lines` output lines. */
  readonly logs: (name: string, lines?: number) => Effect.Effect<string, PreviewError>
  readonly stop: (name: string) => Effect.Effect<void, PreviewError>
  /** `preview.check` from krnl.json: whether to check the preview for console errors before finishing. Default true. */
  readonly checkEnabled: () => Effect.Effect<boolean>
}

export const Reference = Context.Reference<Interface | undefined>("@krnl/PreviewHost", {
  defaultValue: () => undefined,
})
