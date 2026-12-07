# Krnl Hooks and Check Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users enforce standards from `krnl.json` without TypeScript: shell-command hooks around tool calls, plus lint/typecheck/test/security checks that run after edits and must pass before the agent finishes.

**Architecture:** Two new config keys, `hooks` and `checks`, decoded in `@krnl/schema` and passed through `config/normalize.ts` like other atomic keys. A pure engine in `packages/core/src/checks/` decides what to run and what to tell the agent; it takes a `Runner` so tests never spawn processes. A built-in plugin, `krnl.hooks`, wires the engine to the existing `tool.execute.before`, `tool.execute.after`, `session.prompt` and `session.experimental.idle` hooks, and runs commands through the user's configured shell.

**Tech Stack:** Bun, TypeScript, Effect (`Schema`, `Effect.fn`), `AppProcess` + `ChildProcess` for processes, `ShellSelect` for the shell, `@krnl/codegraph/registry` for affected tests.

**Spec:** `docs/superpowers/specs/2026-12-07-krnl-coding-quality-research.md` — recommendations #1, #2 and #11. Roadmap: `docs/superpowers/plans/2026-12-07-krnl-quality-roadmap.md`.

## Global Constraints

- Windows first: commands run through Krnl's configured shell (PowerShell, cmd, Git Bash or pwsh), never through a hardcoded `sh`.
- Off by default: with neither `hooks` nor `checks` in config, behavior is unchanged and nothing is spawned.
- Feedback the agent sees is filtered: ANSI codes stripped, consecutive duplicate lines dropped, at most 60 lines and 4,000 characters per command, with `… (N more lines)` when cut.
- Defaults: `checks.retries` 3 gate rounds per user message, `timeout_ms` 120,000 for checks and 30,000 for hooks.
- A hook or check that cannot start, crashes or times out never blocks a tool call and never fails a session; it is logged with `Effect.logWarning` and reported to the agent as "could not run".
- Repo lint rules apply (pre-push `lint:changed`): a `// SAFETY:` comment before every `as`, no `Record<string, unknown>` dictionary types (use `Map` or `satisfies`), no chained `as unknown as`, blank lines around multi-line statements, no `typeof` runtime checks.
- Run `export PATH="$HOME/.bun/bin:$PATH"` before any `bun` command in Git Bash.

## Review Focus

1. A command whose output is huge (a test run printing 50,000 lines) → the agent gets the capped summary and Krnl does not hold the whole output in the session. Test in Task 2.
2. Paths with spaces (`C:\Users\Jane Doe\app\src\a b.ts`) in `$FILES`/`$FILE` → each path arrives as one argument under PowerShell, cmd and bash. Test in Task 2.
3. A check that keeps failing → the gate stops after `retries` rounds instead of looping forever, and starts again after the next user message. Test in Task 4.
4. A session that only read files → no done gate runs at idle, even with checks configured. Test in Task 4.
5. `checks.test` uses `$TESTS` but the code graph finds no affected tests (or is still indexing) → the test check is skipped with the note "no affected tests found", not run with an empty argument list (which would run the whole suite). Test in Task 3.

---

### Task 1: Config schema for `hooks` and `checks`

**Files:**
- Create: `packages/schema/src/config/hooks.ts`
- Create: `packages/schema/src/config/checks.ts`
- Modify: `packages/schema/src/config.ts` (add two fields after `lsp`, ~line 82)
- Modify: `packages/core/src/config/normalize.ts` (add `hooks` and `checks` to `nativeAtomic`, ~line 224)
- Test: `packages/core/test/config/hooks-checks.test.ts`

**Interfaces:**
- Produces:
  - `ConfigHooks.Command` — `{ command: string; tools?: string[]; extensions?: string[]; timeout_ms?: number }`
  - `ConfigHooks.Info` — `{ before_tool?: Command[]; after_edit?: Command[]; before_done?: Command[] }`
  - `ConfigChecks.Commands` — `{ lint?: string; typecheck?: string; test?: string; security?: string; retries?: number; timeout_ms?: number }`
  - `ConfigChecks.Info` — `"auto" | Commands`
  - `Config.Info` gains `hooks?: ConfigHooks.Info` and `checks?: ConfigChecks.Info`, read with `Config.latest(entries, "hooks" | "checks")`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test } from "bun:test"
import { Config } from "@krnl/core/config"
import { Option } from "effect"

describe("hooks and checks config", () => {
  test("decodes hooks and explicit checks", () => {
    const doc = Option.getOrThrow(Config.parseInline(JSON.stringify({
      hooks: { before_tool: [{ command: "node guard.js", tools: ["shell"] }], after_edit: [{ command: "eslint $FILE", extensions: [".ts"] }] },
      checks: { lint: "bun run lint $FILES", test: "bun test $TESTS", retries: 2 },
    })))
    expect(doc.info.hooks?.before_tool?.[0]?.tools).toEqual(["shell"])
    expect(doc.info.hooks?.after_edit?.[0]?.extensions).toEqual([".ts"])
    expect(doc.info.checks).toMatchObject({ lint: "bun run lint $FILES", test: "bun test $TESTS", retries: 2 })
  })

  test("accepts checks: auto", () => {
    expect(Option.getOrThrow(Config.parseInline('{"checks":"auto"}')).info.checks).toBe("auto")
  })

  test("drops an invalid hooks value instead of rejecting the file", () => {
    const doc = Option.getOrThrow(Config.parseInline('{"hooks":{"after_edit":"nope"},"snapshots":true}'))
    expect(doc.info.hooks?.after_edit).toBeUndefined()
    expect(doc.info.snapshots).toBe(true)
  })
})
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd packages/core && bun test test/config/hooks-checks.test.ts`
Expected: FAIL — `hooks` and `checks` are undefined.

- [ ] **Step 3: Add the schemas and the two `Config.Info` fields**

Follow `packages/schema/src/config/formatter.ts` (`Schema.Class` with `optional` from `../schema.js`). Annotate both new `Config.Info` fields with a `description` like their neighbors: hooks = "Shell commands run before tool calls, after file edits, and before the agent finishes"; checks = "Lint, typecheck, test and security commands the agent must pass; \"auto\" detects them from the project". Add both keys to `nativeAtomic` in `normalize.ts`.

- [ ] **Step 4: Run the test and the existing config tests**

Run: `cd packages/core && bun test test/config/`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add packages/schema/src/config/hooks.ts packages/schema/src/config/checks.ts packages/schema/src/config.ts packages/core/src/config/normalize.ts packages/core/test/config/hooks-checks.test.ts
git commit -m "feat(config): hooks and checks keys"
```

---

### Task 2: Command runner and output summary

**Files:**
- Create: `packages/core/src/checks/run.ts`
- Test: `packages/core/test/checks/run.test.ts`

**Interfaces:**
- Produces (namespace `CheckRun`, exported as `export * as CheckRun from "./run.js"`):
  - `type Outcome = { readonly status: "passed" | "failed" | "blocked" | "unavailable"; readonly exitCode?: number; readonly output: string }` — `blocked` means exit code 2 (used by `before_tool`); `unavailable` means could not start or timed out.
  - `type Runner = (input: { readonly command: string; readonly cwd: string; readonly env: ReadonlyMap<string, string>; readonly timeoutMs: number }) => Effect.Effect<Outcome>` — never fails.
  - `shellArgv(shellPath: string, command: string): readonly string[]`
  - `quotePath(file: string): string`
  - `expand(command: string, tokens: ReadonlyMap<string, readonly string[]>): string` — replaces `$FILE`, `$FILES`, `$TESTS` with space-joined quoted paths.
  - `summarize(text: string): string` — applies the Global Constraints feedback rule.
  - `makeRunner: Effect.Effect<Runner, never, AppProcess.Service | ShellSelect.Service>` — resolves the shell with `ShellSelect.resolve({ priority: "config" })` per call, runs `ChildProcess.make(shell, shellArgv(shell, command), { cwd, env, extendEnv: true, stdin: "ignore" })` through `AppProcess.run` with `{ timeout }`, and summarizes stdout + stderr.

- [ ] **Step 1: Write the failing tests**

```ts
test("shellArgv per shell", () => {
  expect(CheckRun.shellArgv("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "x")).toEqual(["-NoProfile", "-NonInteractive", "-Command", "x"])
  expect(CheckRun.shellArgv("C:\\Program Files\\PowerShell\\7\\pwsh.exe", "x")).toEqual(["-NoProfile", "-NonInteractive", "-Command", "x"])
  expect(CheckRun.shellArgv("C:\\Windows\\System32\\cmd.exe", "x")).toEqual(["/d", "/s", "/c", "x"])
  expect(CheckRun.shellArgv("C:\\Program Files\\Git\\bin\\bash.exe", "x")).toEqual(["-c", "x"])
})

test("expand quotes paths with spaces", () => {
  const tokens = new Map([["$FILES", ["src/a.ts", "C:\\Users\\Jane Doe\\a b.ts"]]])
  expect(CheckRun.expand("eslint $FILES", tokens)).toBe('eslint src/a.ts "C:\\Users\\Jane Doe\\a b.ts"')
  expect(CheckRun.expand("eslint .", tokens)).toBe("eslint .")
})

test("summarize strips color, dedupes and caps", () => {
  const noisy = ["\u001b[31merror\u001b[0m a", "error a", ...Array.from({ length: 100 }, (_, i) => `line ${i}`)].join("\n")
  const out = CheckRun.summarize(noisy)
  expect(out.startsWith("error a\nline 0")).toBe(true)
  expect(out.split("\n").length).toBeLessThanOrEqual(61)
  expect(out).toContain("more lines)")
  expect(CheckRun.summarize("x".repeat(50_000)).length).toBeLessThanOrEqual(4_100)
})
```

Add one integration test that runs a real command through `makeRunner` with the test layer's shell: `node -e "process.exit(2)"` → `status: "blocked"`, `node -e "console.log('ok')"` → `passed` with output `ok`, a nonexistent binary → `failed` or `unavailable` (either, but never an Effect failure), and `node -e "setTimeout(()=>{},5000)"` with `timeoutMs: 200` → `unavailable`.

- [ ] **Step 2: Run them and confirm they fail**

Run: `cd packages/core && bun test test/checks/run.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `packages/core/src/checks/run.ts`**

Match the shell by lowercased basename without `.exe`: `powershell`/`pwsh` → PowerShell argv, `cmd` → cmd argv, anything else → `-c`. `quotePath` wraps in double quotes only when the path contains whitespace. Exit code 0 → `passed`, 2 → `blocked`, other → `failed`.

- [ ] **Step 4: Run the tests**

Run: `cd packages/core && bun test test/checks/run.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/checks/run.ts packages/core/test/checks/run.test.ts
git commit -m "feat(checks): shell-aware command runner with capped output"
```

---

### Task 3: Check detection and affected tests

**Files:**
- Create: `packages/core/src/checks/detect.ts`
- Create: `packages/core/src/checks/affected.ts`
- Test: `packages/core/test/checks/detect.test.ts`, `packages/core/test/checks/affected.test.ts`

**Interfaces:**
- Consumes: `ConfigChecks.Commands` (Task 1).
- Produces:
  - `CheckDetect.detect(directory: string): Effect.Effect<ConfigChecks.Commands, never, FSUtil.Service>` — first manifest found at `directory` wins, in this order:

    | Manifest | lint | typecheck | test |
    |---|---|---|---|
    | `package.json` (scripts; runner from lockfile: `bun.lock`→`bun run`, `pnpm-lock.yaml`→`pnpm run`, `yarn.lock`→`yarn`, else `npm run`) | `lint` script | first of `typecheck`, `type-check`, `check-types`, `tsc` scripts | `test` script |
    | `pyproject.toml` | `ruff check $FILES` if `[tool.ruff]` present | `mypy .` if `[tool.mypy]`, else `pyright` if `[tool.pyright]` | `pytest $TESTS` if `[tool.pytest` present |
    | `Cargo.toml` | `cargo clippy --quiet` | `cargo check --quiet` | `cargo test --quiet` |
    | `go.mod` | `go vet ./...` | `go build ./...` | `go test ./...` |

    Fields with no match stay unset. `security` is never detected.
  - `CheckAffected.tests(project: { id: string; directory: string }, files: readonly string[]): readonly string[]` — via `graphFor(project, { dataDir: Global.Path.data })`: for each file, `entry.queries.lookup(relative path)` ids, then `entry.queries.impact(ids, 3).tests`, de-duplicated, project-relative with forward slashes, at most 50. Returns `[]` if the graph throws or is not ready.

- [ ] **Step 1: Write the failing tests**

Detection: one temp directory per row of the table (write the manifest with `fs.writeFile`) asserting the exact commands, e.g. a `package.json` with scripts `{ "lint": "oxlint", "typecheck": "tsc -b", "test": "bun test" }` plus `bun.lock` → `{ lint: "bun run lint", typecheck: "bun run typecheck", test: "bun run test" }`; an empty directory → `{}`.

Affected tests: build a small graph the way `packages/codegraph/test/verify.test.ts` does (a `cart.ts` exporting `total`, a `cart.test.ts` calling it); assert `tests(project, ["cart.ts"])` equals `["cart.test.ts"]`, and `tests(project, ["unrelated.ts"])` equals `[]`.

- [ ] **Step 2: Run them and confirm they fail**

Run: `cd packages/core && bun test test/checks/detect.test.ts test/checks/affected.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement both modules**

- [ ] **Step 4: Run the tests**

Same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/checks/detect.ts packages/core/src/checks/affected.ts packages/core/test/checks/
git commit -m "feat(checks): detect project checks and affected tests"
```

---

### Task 4: The check engine

**Files:**
- Create: `packages/core/src/checks/engine.ts`
- Test: `packages/core/test/checks/engine.test.ts`

**Interfaces:**
- Consumes: `CheckRun.Runner`, `CheckRun.expand`, `ConfigHooks.Info`, `ConfigChecks.Commands`.
- Produces `CheckEngine.make(input: { readonly hooks: ConfigHooks.Info; readonly checks: ConfigChecks.Commands; readonly run: CheckRun.Runner; readonly directory: string; readonly affectedTests: (files: readonly string[]) => readonly string[] })` returning:
  - `beforeTool(event: { tool: string; input: unknown; sessionID: string }): Effect.Effect<{ readonly block?: string }>` — runs every `before_tool` hook whose `tools` patterns match (`*` wildcard; no `tools` = all tools) with env `KRNL_TOOL`, `KRNL_TOOL_INPUT` (JSON, cut at 32 KB), `KRNL_SESSION_ID`, `KRNL_PROJECT_DIR`. The first `blocked` outcome returns `{ block: "Blocked by hook `<command>`:\n<output>" }`.
  - `afterEdit(event: { sessionID: string; files: readonly string[] }): Effect.Effect<string>` — records the files as edited for the session; runs matching `after_edit` hooks once per file (`$FILE`, env `KRNL_FILE`) and `checks.lint` once with `$FILES`; returns the text to append to the tool result (empty when all pass), one block per failing command: `\n\nCheck \`<command>\` failed:\n<output>`.
  - `prompt(sessionID: string): void` — resets the session's gate round counter.
  - `idle(sessionID: string): Effect.Effect<string | undefined>` — returns `undefined` when the session has no edited files since the last passing gate or its rounds reached `retries`; otherwise runs `checks.lint`, `checks.typecheck`, `checks.test` (`$TESTS` from `affectedTests(edited)`; skipped with note "no affected tests found" when that is empty), `checks.security`, then every `before_done` hook. All pass → clears the edited set, returns `undefined`. Any fail → increments rounds, returns the message for the agent:

    ```text
    Before finishing, these checks failed (round <n> of <retries>). Fix them, then finish:
    <one block per failing command, as in afterEdit>
    ```

- [ ] **Step 1: Write the failing tests** (fake `Runner` recording every call; outcomes scripted per command)

```ts
test("before_tool blocks on exit 2 and only for matching tools", ...)
// hooks.before_tool = [{ command: "guard", tools: ["shell"] }]; runner returns blocked for "guard"
// beforeTool({ tool: "read" }) → {} and runner not called; beforeTool({ tool: "shell" }) → block contains "Blocked by hook `guard`"

test("afterEdit runs lint on the edited files and reports failures", ...)
// checks.lint = "eslint $FILES"; runner fails → returned text contains 'Check `eslint src/a.ts` failed'

test("idle does nothing when the session edited nothing", ...)
// checks configured; idle("s") → undefined; runner never called

test("idle gates until checks pass, then stops", ...)
// afterEdit({ files: ["src/a.ts"] }); typecheck fails once then passes
// idle → message containing "round 1 of 3"; idle → undefined; idle again → undefined with no new runner calls

test("idle gives up after retries and resumes after the next prompt", ...)
// retries: 2, typecheck always fails: idle → round 1, idle → round 2, idle → undefined; prompt("s"); idle → round 1

test("test check skips when no affected tests are found", ...)
// checks.test = "bun test $TESTS", affectedTests → []; idle runs no test command; passes
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `cd packages/core && bun test test/checks/engine.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `engine.ts`** — per-session state in `Map<string, { edited: Set<string>; rounds: number }>`.

- [ ] **Step 4: Run the tests**

Same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/checks/engine.ts packages/core/test/checks/engine.test.ts
git commit -m "feat(checks): hook and done-gate engine"
```

---

### Task 5: The `krnl.hooks` plugin

**Files:**
- Create: `packages/core/src/plugin/hooks-config.ts`
- Modify: `packages/core/src/plugin/internal.ts` (import and add `HooksConfigPlugin.Plugin` to the built-in list next to `PlanPlugin.Plugin`, ~line 216)
- Test: `packages/core/test/plugin/hooks-config.test.ts`

**Interfaces:**
- Consumes: `CheckEngine.make`, `CheckRun.makeRunner`, `CheckDetect.detect`, `CheckAffected.tests`, `Config.latest(entries, "hooks" | "checks")`.
- Produces: `HooksConfigPlugin.Plugin = define({ id: "krnl.hooks", effect })`, which:
  - reads config through `ConfigEntryObserver.observe` (as `config/plugin/formatter.ts` does) and rebuilds the engine when config changes; when both keys are absent it registers nothing;
  - resolves `checks: "auto"` with `CheckDetect.detect(location.project.directory)` once per engine build;
  - `ctx.tool.hook("execute.before")` → `beforeTool`; a `block` makes the callback return `Effect.fail(new ToolFailure({ message: block }))` (`ToolFailure` from `@krnl/ai/effect`; `execute.before` is the only hook whose failure channel is `Tool.Error`, see `ToolFailures` in `packages/plugin/src/effect/tool.ts`);
  - `ctx.tool.hook("execute.after")` → for `edit`/`write`/`patch` with `status === "completed"`, take paths from `event.result.metadata.files[].file`, resolve them against the project directory, skip files that no longer exist, call `afterEdit`, and append a non-empty result as a `{ type: "text" }` item to `event.result.content`;
  - `ctx.session.hook("prompt")` → `engine.prompt(event.sessionID)`, except when `event.metadata?.source === "checks"`: the gate's own synthetic message also passes through this hook, and resetting the round counter on it would loop forever;
  - `ctx.session.hook("experimental.idle")` → when `idle` returns text, admit it with `ctx.session.synthetic({ sessionID, text, metadata: { source: "checks" } })` (as `plugin/goal.ts` does); skip while `event.background` is non-empty.

- [ ] **Step 1: Write the failing test** using the stubbed `host({...})` pattern from `test/plugin/plan.test.ts`, capturing the four hook callbacks. With config `{ checks: { lint: "lint $FILES" } }` and a stub runner layer:

```ts
// after hook for an "edit" event whose metadata.files = [{ file: "src/a.ts" }] and a failing lint
//   → event.result.content gains a text item containing "Check `lint src/a.ts` failed"
// after hook for a "read" event → content unchanged
// idle hook after that edit → ctx.session.synthetic called once with metadata.source "checks"
// prompt hook with metadata { source: "checks" } does not reset rounds: with retries 1 and lint always failing,
//   idle → synthetic; prompt({ metadata: { source: "checks" } }); idle → no second synthetic
// before hook for "shell" with hooks.before_tool [{ command: "guard", tools: ["shell"] }] and a blocked outcome
//   → the callback's Effect fails with a ToolFailure whose message contains "Blocked by hook `guard`"
// with config {} → no hooks registered
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd packages/core && bun test test/plugin/hooks-config.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the plugin and register it**

- [ ] **Step 4: Run the plugin tests and the supervisor test** (the built-in list changed)

Run: `cd packages/core && bun test test/plugin/hooks-config.test.ts test/plugin/supervisor.test.ts test/location-layer.test.ts`
Expected: PASS. If the supervisor test lists active built-in plugin ids, add `krnl.hooks` to its expectation.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/plugin/hooks-config.ts packages/core/src/plugin/internal.ts packages/core/test/plugin/
git commit -m "feat(plugin): krnl.hooks wires config hooks and checks into sessions"
```

---

### Task 6: Verify in the app, document, ship

**Files:**
- Modify: `README.md` (a "Hooks and checks" section with the example below), `CHANGELOG.md` (next version entry)

- [ ] **Step 1: Full checks**

Run: `bun turbo typecheck` then `cd packages/core && bun test test/checks test/config test/plugin`
Expected: typecheck 0 errors; all tests pass.

- [ ] **Step 2: Live check in the dev app** with this project config in a scratch TypeScript project:

```json
{ "checks": { "lint": "npx --yes oxlint $FILES", "typecheck": "npx --yes tsc --noEmit" } }
```

Ask the agent to add a function with an unused variable and a type error. Expected: the edit result shows the oxlint finding; when the agent tries to finish, it receives "Before finishing, these checks failed (round 1 of 3)", fixes the code, and finishes once both pass. Then set `"hooks": { "before_tool": [{ "command": "exit 2", "tools": ["shell"] }] }` and ask for any shell command. Expected: the call is rejected with "Blocked by hook `exit 2`".

- [ ] **Step 3: Document**, using the same example, a table of the `$FILE`/`$FILES`/`$TESTS` tokens and `KRNL_*` variables, and the exit-code-2 rule.

- [ ] **Step 4: Commit and push**

```bash
git add README.md CHANGELOG.md
git commit -m "docs: hooks and checks"
git push origin HEAD
```
