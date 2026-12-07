export * as ConfigPreview from "./preview.js"

import { Schema } from "effect"
import { optional } from "../schema.js"

/** One dev server the agent can start: `command` runs in the project folder (or `cwd`) and serves on `port`. */
export class Server extends Schema.Class<Server>("Config.Preview.Server")({
  name: Schema.String,
  command: Schema.String,
  port: Schema.Number,
  /** The page to open; `http://localhost:<port>` when unset. */
  url: Schema.String.pipe(optional),
  /** Relative to the project folder. */
  cwd: Schema.String.pipe(optional),
}) {}

export class Info extends Schema.Class<Info>("Config.Preview.Info")({
  servers: Server.pipe(Schema.Array, optional),
  /** Reload the preview and send console errors back before the agent finishes a turn that changed UI files. Default true. */
  check: Schema.Boolean.pipe(optional),
}) {}
