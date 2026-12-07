export * as ConfigChecks from "./checks.js"

import { Schema } from "effect"
import { optional } from "../schema.js"

/** The project's check commands. `$FILES` is the edited files, `$TESTS` the tests the code graph links to them. */
export class Commands extends Schema.Class<Commands>("Config.Checks.Commands")({
  lint: Schema.String.pipe(optional),
  typecheck: Schema.String.pipe(optional),
  test: Schema.String.pipe(optional),
  security: Schema.String.pipe(optional),
  /** Rounds the agent gets to make failing checks pass before it may finish. Defaults to 3. */
  retries: Schema.Number.pipe(optional),
  timeout_ms: Schema.Number.pipe(optional),
}) {}

/** `"auto"` detects the commands from the project's manifest. */
export const Info = Schema.Union([Schema.Literal("auto"), Commands])
export type Info = typeof Info.Type
