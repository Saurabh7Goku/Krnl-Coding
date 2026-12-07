export * as HooksConfigPlugin from "./hooks-config.js"

import { ToolFailure } from "@krnl/ai/effect"
import type { Plugin as PluginApi } from "@krnl/plugin/effect"
import type { SessionIdleBackground } from "@krnl/plugin/effect/session"
import { define } from "@krnl/plugin/effect/plugin"
import type { ConfigChecks } from "@krnl/schema/config/checks"
import type { ConfigHooks } from "@krnl/schema/config/hooks"
import type { Tool } from "@krnl/schema/tool"
import { Effect } from "effect"
import { existsSync } from "fs"
import path from "path"
import { CheckAffected } from "../checks/affected.js"
import { CheckDetect } from "../checks/detect.js"
import { CheckEngine } from "../checks/engine.js"
import { CheckRun } from "../checks/run.js"
import { FSUtil } from "@krnl/util/fs-util"
import { Config } from "../config.js"
import { ConfigEntryObserver } from "../config/plugin/entry-observer.js"
import { ShellSelect } from "../shell/select.js"

export type Settings = { readonly hooks?: ConfigHooks.Info; readonly checks?: ConfigChecks.Info }

export type Deps = {
  readonly settings: () => Settings
  readonly run: CheckRun.Runner
  readonly affectedTests: (files: readonly string[]) => readonly string[]
  readonly detect: () => Effect.Effect<ConfigChecks.Commands>
  readonly exists: (file: string) => boolean
  /** Quotes paths for the shell commands run in. */
  readonly quote: () => Effect.Effect<CheckRun.Quote>
}

const EDIT_TOOLS = new Set(["edit", "write", "patch"])

/** The files an edit or patch call reports in its result metadata (`files[].file`); a write call lists none, so its `path`. */
function editedFiles(tool: string, input: unknown, metadata: unknown): readonly string[] {
  if (tool === "write") return input instanceof Object && "path" in input && typeof input.path === "string" ? [input.path] : []

  if (!(metadata instanceof Object) || !("files" in metadata) || !Array.isArray(metadata.files)) return []

  return metadata.files.flatMap((entry: unknown) =>
    entry instanceof Object && "file" in entry && typeof entry.file === "string" ? [entry.file] : [],
  )
}

type Content = Tool.Result["content"]

/** A tool result's content with one more text item after it. */
function appendText(content: Content, text: string): Content {
  const item = { type: "text" as const, text }

  if (content === undefined) return [item]

  if (typeof content === "string") return [{ type: "text" as const, text: content }, item]

  return [...content, item]
}

// The Session's own subagent, image, video or Code Mode job wakes it when done, and the gate runs then. Its shells may
// never finish (a dev server), so they do not hold the gate back.
function waiting(sessionID: string, background: ReadonlyArray<SessionIdleBackground>) {
  return background.some((work) => work.kind !== "shell" && work.sessionID === sessionID)
}

function sourceOf(metadata: unknown) {
  return metadata instanceof Object && "source" in metadata ? metadata.source : undefined
}

/**
 * Wires `hooks` and `checks` from config into tool calls and sessions. Hooks stay registered while both are unset and
 * do nothing, so a config change takes effect without a restart; `reload` rebuilds the engine from current settings.
 */
export const install = Effect.fnUntraced(function* (ctx: PluginApi.Context, deps: Deps) {
  const directory = ctx.location.project.directory
  let engine: CheckEngine.Engine | undefined

  const reload = Effect.gen(function* () {
    const settings = deps.settings()

    if (!settings.hooks && !settings.checks) {
      engine = undefined

      return
    }
    const checks = settings.checks === "auto" ? yield* deps.detect() : (settings.checks ?? {})
    const quote = yield* deps.quote()

    engine = CheckEngine.make({
      // SAFETY: an absent hooks key means no hooks; every field of ConfigHooks.Info is optional.
      hooks: settings.hooks ?? ({} as ConfigHooks.Info),
      checks,
      run: deps.run,
      directory,
      affectedTests: deps.affectedTests,
      exists: (file) => deps.exists(path.resolve(directory, file)),
      quote,
    })
  })

  yield* reload

  yield* ctx.tool.hook("execute.before", (event) =>
    Effect.gen(function* () {
      if (!engine) return
      const result = yield* engine.beforeTool({ tool: event.tool, input: event.input, sessionID: event.sessionID })

      if (result.block) return yield* Effect.fail(new ToolFailure({ message: result.block }))
    }),
  )

  yield* ctx.tool.hook("execute.after", (event) =>
    Effect.gen(function* () {
      if (!engine || event.status !== "completed" || !EDIT_TOOLS.has(event.tool)) return
      const files = editedFiles(event.tool, event.input, event.result.metadata)
        .map((file) => path.resolve(ctx.location.directory, file))
        .filter(deps.exists)
        .map((file) => path.relative(directory, file))
        // Outside the project: checks run in the project folder and would lint someone else's code.
        .filter((file) => !file.startsWith("..") && !path.isAbsolute(file))
        .map((file) => file.replaceAll("\\", "/"))

      if (files.length === 0) return
      const text = yield* engine.afterEdit({ sessionID: event.sessionID, files })

      if (text) event.result = { ...event.result, content: appendText(event.result.content, text.replace(/^\n+/, "")) }
    }),
  )

  yield* ctx.session.hook("prompt", (event) =>
    Effect.sync(() => {
      // The gate's own message passes through here too; resetting on it would loop forever.
      if (sourceOf(event.metadata) !== "checks") engine?.prompt(event.sessionID)
    }),
  )

  yield* ctx.session.hook("experimental.idle", (event) =>
    Effect.gen(function* () {
      if (!engine || waiting(event.sessionID, event.background)) return
      const text = yield* engine.idle(event.sessionID)

      if (text) yield* ctx.session.synthetic({ sessionID: event.sessionID, text, metadata: { source: "checks" } })
    }).pipe(Effect.catchCause((cause) => Effect.logWarning("checks gate failed", { cause }))),
  )

  return { reload }
})

export const Plugin = define({
  id: "krnl.hooks",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const run = yield* CheckRun.makeRunner
    const shells = yield* ShellSelect.Service
    const project = { id: ctx.location.project.id, directory: ctx.location.project.directory }
    const holder: { reload?: Effect.Effect<void> } = {}
    const loaded = yield* ConfigEntryObserver.observe(
      config,
      ctx.event,
      Effect.suspend(() => holder.reload ?? Effect.void),
      (entries) => [Config.latest(entries, "hooks"), Config.latest(entries, "checks")],
    )
    const fs = yield* FSUtil.Service
    const detect = CheckDetect.detect(project.directory).pipe(Effect.provideService(FSUtil.Service, fs))
    const installed = yield* install(ctx, {
      settings: () => ({ hooks: Config.latest(loaded.entries, "hooks"), checks: Config.latest(loaded.entries, "checks") }),
      run,
      affectedTests: (files) => CheckAffected.forProject(project, files),
      detect: () => detect,
      exists: existsSync,
      // Resolved when settings load; the runner resolves per command, so a shell changed in between quotes for the old one.
      quote: () => shells.resolve({ priority: "config" }).pipe(Effect.map(CheckRun.quoterFor)),
    })

    holder.reload = installed.reload
  }),
})
