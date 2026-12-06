import { Config } from "@opencode/core/config"
import { Location } from "@opencode/core/location"
import type { FileLocation } from "@opencode/lsp/manager"
import { lspFor } from "@opencode/lsp/registry"
import type { LspConfig } from "@opencode/lsp/servers"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import path from "node:path"
import { Api } from "../api"

/** The project's language servers, configured from the `lsp` config key. */
const manager = Effect.gen(function* () {
  const location = yield* Location.Service
  const config = yield* Config.Service
  // SAFETY: Config.LSP.Info decodes to exactly the boolean-or-record shape LspConfig describes.
  const lsp = Config.latest(yield* config.entries(), "lsp") as LspConfig | undefined

  return lspFor(location.project.directory, lsp)
})

/** A request path as an absolute path inside the project; anything outside is refused. */
const inside = (root: string, file: string) =>
  Effect.gen(function* () {
    const absolute = path.resolve(root, file)
    const relative = path.relative(root, absolute)

    if (relative.startsWith("..") || path.isAbsolute(relative))
      return yield* new InvalidRequestError({ message: `${file} is outside the project`, field: "path" })

    return absolute
  })

const shown = (root: string) => (location: FileLocation) => {
  const relative = path.relative(root, location.path)
  const outside = relative.startsWith("..") || path.isAbsolute(relative)

  return { ...location, path: outside ? location.path : relative.split(path.sep).join("/") }
}

/**
 * Language features never fail the request: a server that is missing, starting or crashed yields an
 * empty answer, and lsp.status says why.
 */
const quietly = <A>(run: () => Promise<A>, fallback: A) =>
  Effect.tryPromise(run).pipe(Effect.orElseSucceed(() => fallback))

type At = { path: string; line: number; character: number; text?: string }

const positioned = <A>(fallback: A, run: (lsp: ReturnType<typeof lspFor>, file: string, at: At) => Promise<A>) =>
  Effect.fnUntraced(function* (ctx: { payload: At }) {
    const lsp = yield* manager
    const file = yield* inside(lsp.root, ctx.payload.path)

    return yield* quietly(() => run(lsp, file, ctx.payload), fallback)
  })

export const LspHandler = HttpApiBuilder.group(Api, "server.lsp", (handlers) =>
  handlers
    .handle("lsp.status", () =>
      Effect.gen(function* () {
        const lsp = yield* manager

        return { servers: lsp.status() }
      }),
    )
    .handle(
      "lsp.sync",
      Effect.fnUntraced(function* (ctx) {
        const lsp = yield* manager
        const file = yield* inside(lsp.root, ctx.payload.path)
        yield* quietly(() => lsp.sync(file, ctx.payload.text), undefined)
      }),
    )
    .handle(
      "lsp.completion",
      positioned([], (lsp, file, at) => lsp.completion(file, at, at.text)),
    )
    .handle(
      "lsp.hover",
      positioned(null, async (lsp, file, at) => (await lsp.hover(file, at, at.text)) ?? null),
    )
    .handle(
      "lsp.signature",
      positioned(null, async (lsp, file, at) => (await lsp.signature(file, at, at.text)) ?? null),
    )
    .handle(
      "lsp.definition",
      positioned([], async (lsp, file, at) => (await lsp.definition(file, at, at.text)).map(shown(lsp.root))),
    )
    .handle(
      "lsp.references",
      positioned([], async (lsp, file, at) => (await lsp.references(file, at, at.text)).map(shown(lsp.root))),
    )
    .handle(
      "lsp.diagnostics",
      Effect.fnUntraced(function* (ctx) {
        const lsp = yield* manager
        const file = yield* inside(lsp.root, ctx.payload.path)

        return yield* quietly(() => lsp.diagnostics(file, { text: ctx.payload.text, waitMs: 2500 }), [])
      }),
    ),
)
