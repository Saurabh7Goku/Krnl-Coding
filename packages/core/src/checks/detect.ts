export * as CheckDetect from "./detect.js"

import { Effect } from "effect"
import path from "path"
import { FSUtil } from "@krnl/util/fs-util"

/** The detected subset of ConfigChecks.Commands; `security` is never detected. */
type Commands = { lint?: string; typecheck?: string; test?: string }

const TYPECHECK_SCRIPTS = ["typecheck", "type-check", "check-types", "tsc"]

/** The check commands a project's manifest implies, for `checks: "auto"`. The first manifest found wins. */
export const detect = Effect.fn("CheckDetect.detect")(function* (directory: string) {
  const fs = yield* FSUtil.Service
  const read = (name: string) =>
    fs.readFileStringSafe(path.join(directory, name)).pipe(Effect.orElseSucceed(() => undefined))
  const has = (name: string) => fs.existsSafe(path.join(directory, name))

  const pkg = yield* read("package.json")

  if (pkg !== undefined) {
    const scripts = scriptNames(pkg)
    const run = yield* scriptRunner(directory)
    const result: Commands = {}
    const typecheck = TYPECHECK_SCRIPTS.find((name) => scripts.has(name))

    if (scripts.has("lint")) result.lint = `${run} lint`

    if (typecheck) result.typecheck = `${run} ${typecheck}`

    if (scripts.has("test")) result.test = `${run} test`

    return result
  }

  const pyproject = yield* read("pyproject.toml")

  if (pyproject !== undefined) {
    const result: Commands = {}

    if (pyproject.includes("[tool.ruff")) result.lint = "ruff check $FILES"

    if (pyproject.includes("[tool.mypy")) result.typecheck = "mypy ."
    else if (pyproject.includes("[tool.pyright")) result.typecheck = "pyright"

    if (pyproject.includes("[tool.pytest")) result.test = "pytest $TESTS"

    return result
  }

  if (yield* has("Cargo.toml"))
    return { lint: "cargo clippy --quiet", typecheck: "cargo check --quiet", test: "cargo test --quiet" }

  if (yield* has("go.mod")) return { lint: "go vet ./...", typecheck: "go build ./...", test: "go test ./..." }

  return {}
})

/** How to run a package.json script in `directory`, from its lockfile: `bun run`, `pnpm run`, `yarn` or `npm run`. */
export const scriptRunner = Effect.fn("CheckDetect.scriptRunner")(function* (directory: string) {
  const fs = yield* FSUtil.Service
  const has = (name: string) => fs.existsSafe(path.join(directory, name))

  if ((yield* has("bun.lock")) || (yield* has("bun.lockb"))) return "bun run"

  if (yield* has("pnpm-lock.yaml")) return "pnpm run"

  if (yield* has("yarn.lock")) return "yarn"

  return "npm run"
})

/** Script names from package.json text; none when it is not valid JSON. */
function scriptNames(text: string): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(text)

    if (!(parsed instanceof Object) || !("scripts" in parsed) || !(parsed.scripts instanceof Object)) return new Set()

    return new Set(Object.keys(parsed.scripts))
  } catch {
    return new Set()
  }
}
