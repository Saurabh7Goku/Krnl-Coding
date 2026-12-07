export * as ConfigHooks from "./hooks.js"

import { Schema } from "effect"
import { optional } from "../schema.js"

/** One shell command run at a hook point, through the configured shell. */
export class Command extends Schema.Class<Command>("Config.Hooks.Command")({
  command: Schema.String,
  /** before_tool only: tool names this hook applies to, `*` as a wildcard. All tools when unset. */
  tools: Schema.String.pipe(Schema.Array, optional),
  /** after_edit only: file extensions (with the dot) this hook applies to. All files when unset. */
  extensions: Schema.String.pipe(Schema.Array, optional),
  timeout_ms: Schema.Number.pipe(optional),
}) {}

export class Info extends Schema.Class<Info>("Config.Hooks.Info")({
  /** Runs before a tool call; exit code 2 rejects the call with the command's output. */
  before_tool: Command.pipe(Schema.Array, optional),
  /** Runs after a file edit; a failing command's output is added to the edit's result. */
  after_edit: Command.pipe(Schema.Array, optional),
  /** Runs before the agent finishes a turn that edited files; failures send the agent back to fix them. */
  before_done: Command.pipe(Schema.Array, optional),
}) {}
