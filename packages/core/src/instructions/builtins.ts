export * as InstructionBuiltIns from "./builtins.js"

import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { Global } from "@opencode/util/global"
import { Location } from "../location.js"
import { existsSync } from "node:fs"
import { Instructions } from "./index.js"
import { graphFor, startupMap } from "@opencode/codegraph/registry"

/** A session's working directory as the model writes it, when one is set. */
export interface Cwd {
  /** A path on this server, or `machine:/path` for a paired machine. */
  readonly path: string
  /** The machine holding the directory, when it is not this server. */
  readonly machine?: string
}

export interface Interface {
  /** Loads the built-in instructions, with the session's working directory when it has one. */
  readonly load: (input?: { readonly cwd?: Cwd }) => Effect.Effect<Instructions.List>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/InstructionBuiltIns") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const global = yield* Global.Service
    const location = yield* Location.Service
    return Service.of({
      load: (input) =>
        Effect.succeed(
          Instructions.combine([
            Instructions.make({
              key: Instructions.Key.make("core/date"),
              codec: Schema.toCodecJson(Schema.String),
              read: DateTime.nowAsDate.pipe(Effect.map((date) => date.toDateString())),
              render: {
                initial: (date) => `Today's date: ${date}`,
                changed: (_previous, date) => `Today's date is now: ${date}`,
              },
            }),
            Instructions.make({
              key: Instructions.Key.make("core/environment"),
              codec: Schema.toCodecJson(Schema.String),
              read: Effect.sync(() =>
                environment(input?.cwd, {
                  directory: location.directory,
                  projectDirectory: location.project.directory,
                  git: location.vcs?.type === "git" ? "yes" : "no",
                  platform: process.platform,
                  temporary: global.tmp,
                }),
              ),
              render: {
                initial: (environment) =>
                  ["Here is some useful information about the environment you are running in:", environment].join("\n"),
                changed: (_previous, environment) =>
                  ["The environment you are running in is now:", environment].join("\n"),
              },
            }),
            ...(codeGraphEnabled(location.project.directory)
              ? [codeGraphInstruction(location.project, global.data)]
              : []),
          ]),
        ),
    })
  }),
)

/** Off in core's own tests, whose fixtures name folders that do not exist, and for folders that are not on disk. */
const codeGraphEnabled = (directory: string) => process.env.OPENCODE_TEST_HOME === undefined && existsSync(directory)

const codeGraphInstruction = (project: { readonly id: string; readonly directory: string }, dataDir: string) =>
  Instructions.make({
    key: Instructions.Key.make("krnl/codegraph"),
    codec: Schema.toCodecJson(Schema.String),
    read: Effect.sync(() => codeGraphBlock(project, dataDir)),
    render: {
      initial: (block) => block,
      // The map is given once; a session that started while indexing hears when the graph is ready.
      changed: (previous, block) => (previous.startsWith(INDEXING) && !block.startsWith(INDEXING) ? block : undefined),
    },
  })

const INDEXING = "Krnl's code graph for this project is still indexing"

const GRAPH_GUIDE = [
  "Krnl keeps a code graph of this project. To find code, prefer the graph tools over grep:",
  "- code_find to locate a symbol or file, code_outline for a file's structure, code_snippet to read one symbol.",
  "- code_callers / code_callees / code_impact before changing a symbol, to see what depends on it and which tests cover it.",
  "- grep and glob for literal strings, config values, rare identifiers and non-code files.",
  "- note_add when you learn a decision, gotcha or user preference worth keeping for later sessions; note_search to recall them.",
].join("\n")

/** The graph guidance and the ranked project map, or a note that the graph is still being built. */
function codeGraphBlock(project: { readonly id: string; readonly directory: string }, dataDir: string) {
  try {
    const entry = graphFor({ id: project.id, directory: project.directory }, { dataDir })
    const map = startupMap(entry)

    if (map === undefined) return `${INDEXING}; use grep and glob until the code_* tools answer.`

    return map ? `${GRAPH_GUIDE}\n\nProject map (most depended-on files first):\n${map}` : GRAPH_GUIDE
  } catch {
    return GRAPH_GUIDE
  }
}

/**
 * The environment block. A cwd on a paired machine is a different computer, so this server's
 * workspace, repository and platform are left out rather than claimed for it.
 */
function environment(
  cwd: Cwd | undefined,
  local: {
    readonly directory: string
    readonly projectDirectory: string
    readonly git: string
    readonly platform: string
    readonly temporary: string
  },
) {
  if (!cwd || (cwd.machine === undefined && cwd.path === local.directory))
    return box([
      `  Working directory: ${local.directory}`,
      `  Workspace root folder: ${local.projectDirectory}`,
      `  Is directory a git repo: ${local.git}`,
      `  Platform: ${local.platform}`,
      preferTemporary(local.temporary),
    ])
  if (cwd.machine)
    return box([
      `  Working directory: ${cwd.path}`,
      `  Machine: ${cwd.machine}`,
      `  Commands and relative paths run on ${cwd.machine}, not on this server.`,
    ])
  return box([`  Working directory: ${cwd.path}`, `  Platform: ${local.platform}`, preferTemporary(local.temporary)])
}

const box = (lines: ReadonlyArray<string>) => ["<env>", ...lines, "</env>"].join("\n")

const preferTemporary = (path: string) =>
  `  Prefer ${path} over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`

export const node = makeLocationNode({ service: Service, layer, deps: [Global.node, Location.node] })
