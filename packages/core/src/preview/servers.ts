export * as PreviewServers from "./servers.js"

import { PreviewHost } from "@krnl/plugin-browser/preview-host"
import type { ConfigPreview } from "@krnl/schema/config/preview"
import { Deferred, Duration, Effect, Exit, Scope } from "effect"
import net from "node:net"
import path from "path"
import { Shell } from "../shell.js"

/** A started dev-server process, as the preview service needs it. */
export type Process = {
  /** Resolves with the exit code when the process ends. */
  readonly exited: Effect.Effect<number>
  /** Everything it printed so far (or its recent tail). */
  readonly output: () => Effect.Effect<string>
  readonly stop: Effect.Effect<void>
}

export type Spawn = (input: { readonly command: string; readonly cwd: string }) => Effect.Effect<Process, PreviewHost.PreviewError>

export type Input = {
  /** The configured servers, read on every start so `krnl.json` edits apply at once. */
  readonly servers: () => Effect.Effect<readonly ConfigPreview.Server[]>
  /** `preview.check`; the automatic UI check runs unless it is false. */
  readonly checkEnabled?: () => Effect.Effect<boolean>
  readonly detect: () => Effect.Effect<ConfigPreview.Server | undefined>
  readonly spawn: Spawn
  readonly directory: string
  readonly portOpen: (port: number) => Effect.Effect<boolean>
  readonly readyTimeoutMs?: number
  /**
   * The permission a shell call running `command` in `cwd` needs, asked for the exact command right before it spawns.
   * Starts without a caller (tests, Krnl itself) skip it.
   */
  readonly authorize?: (caller: PreviewHost.Caller, command: string, cwd: string) => Effect.Effect<void, PreviewHost.PreviewError>
  /** Held while a server Krnl started runs, so an idle project is not closed (and its server killed) under the user. */
  readonly retain?: Effect.Effect<void, never, Scope.Scope>
}

type Started = PreviewHost.Server & { readonly reused: boolean }

type Running = { readonly server: PreviewHost.Server; readonly process?: Process; readonly scope?: Scope.Closeable }

const READY_TIMEOUT_MS = 60_000
const POLL = Duration.millis(250)
const FAILURE_LINES = 40
const DEFAULT_LOG_LINES = 100
const MAX_LOG_LINES = 500

const tail = (text: string, lines: number) => text.replace(/\r\n?/g, "\n").trimEnd().split("\n").slice(-lines).join("\n")

/** The project's dev servers. Closing the scope stops every server this service started. */
export const make = Effect.fnUntraced(function* (input: Input) {
  const running = new Map<string, Running>()
  const starting = new Map<string, Deferred.Deferred<Started, PreviewHost.PreviewError>>()
  const readyTimeout = input.readyTimeoutMs ?? READY_TIMEOUT_MS
  const hostScope = yield* Scope.Scope

  yield* Effect.addFinalizer(() =>
    Effect.forEach([...running.values()], (entry) => entry.process?.stop ?? Effect.void, {
      discard: true,
      concurrency: "unbounded",
    }),
  )

  // Forgets a server and lets the project close again; only the entry for this very process, so a restart is kept.
  const forget = (name: string, process?: Process) =>
    Effect.suspend(() => {
      const entry = running.get(name)

      if (!entry || (process && entry.process !== process)) return Effect.void
      running.delete(name)

      return entry.scope ? Scope.close(entry.scope, Exit.void) : Effect.void
    })

  const pick = Effect.fnUntraced(function* (name?: string) {
    const servers = yield* input.servers()
    const configured = name === undefined ? servers[0] : servers.find((server) => server.name === name)

    if (configured) return { config: configured, detected: false }
    const detected = yield* input.detect()

    if (detected && (name === undefined || detected.name === name)) return { config: detected, detected: true }

    return yield* new PreviewHost.PreviewError({
      message:
        name === undefined || servers.length === 0
          ? "No dev server configured or detected. Add preview.servers to krnl.json."
          : `No dev server named "${name}". Configured: ${servers.map((server) => server.name).join(", ")}.`,
    })
  })

  const launch = Effect.fnUntraced(function* (config: ConfigPreview.Server, detected: boolean, caller?: PreviewHost.Caller) {
    const existing = running.get(config.name)

    if (existing && (yield* input.portOpen(existing.server.port))) return { ...existing.server, reused: true }

    if (existing) {
      // It stopped listening (crashed or still restarting); start it again rather than hand out a dead URL.
      yield* existing.process?.stop ?? Effect.void
      yield* forget(config.name)
    }
    const server: PreviewHost.Server = {
      name: config.name,
      url: config.url ?? `http://localhost:${config.port}`,
      port: config.port,
      command: config.command,
      startedByKrnl: true,
    }

    if (yield* input.portOpen(config.port)) {
      // A guessed port proves nothing: another project's dev server often holds the same default.
      if (detected)
        return yield* new PreviewHost.PreviewError({
          message: `Port ${config.port} is already in use by another program, and Krnl cannot tell whether it is this project's app. Stop that program, or add preview.servers to krnl.json with this project's port.`,
        })
      // The configured port already answers: use that server, never stop it.
      const external = { ...server, startedByKrnl: false }

      running.set(config.name, { server: external })

      return { ...external, reused: true }
    }
    const cwd = path.resolve(input.directory, config.cwd ?? ".")

    if (caller && input.authorize) yield* input.authorize(caller, config.command, cwd)
    const process = yield* input.spawn({ command: config.command, cwd })
    const scope = yield* Scope.fork(hostScope)

    if (input.retain) yield* input.retain.pipe(Scope.provide(scope))
    running.set(config.name, { server, process, scope })
    // Whenever it ends (crash, stop, Ctrl+C in its own terminal), drop it so the project may close.
    yield* process.exited.pipe(Effect.andThen(forget(config.name, process)), Effect.forkIn(hostScope))
    const ready = Effect.gen(function* () {
      while (!(yield* input.portOpen(config.port))) yield* Effect.sleep(POLL)

      return { type: "ready" as const }
    })
    const outcome = yield* Effect.raceAll([
      ready,
      process.exited.pipe(Effect.map((code) => ({ type: "exited" as const, code }))),
      Effect.sleep(Duration.millis(readyTimeout)).pipe(Effect.as({ type: "timeout" as const })),
    ])

    if (outcome.type === "ready") return { ...server, reused: false }
    const logs = tail(yield* process.output(), FAILURE_LINES)

    if (outcome.type === "exited") {
      yield* forget(config.name, process)

      return yield* new PreviewHost.PreviewError({
        message: `${config.name} (${config.command}) exited with code ${outcome.code} before it opened port ${config.port}.`,
        logs,
      })
    }

    return yield* new PreviewHost.PreviewError({
      message: `${config.name} did not open port ${config.port} within ${Math.round(readyTimeout / 1000)} s. It is still running; check its logs or stop it.`,
      logs,
    })
  })

  const start = Effect.fnUntraced(function* (name?: string, caller?: PreviewHost.Caller) {
    const { config, detected } = yield* pick(name)
    const pending = starting.get(config.name)

    // A start already in flight for this server: share its result instead of launching a second process.
    if (pending) return yield* Deferred.await(pending)
    const deferred = yield* Deferred.make<Started, PreviewHost.PreviewError>()

    starting.set(config.name, deferred)

    // Settled however the launch ends, interruption included, so a cancelled start never blocks the next one.
    return yield* launch(config, detected, caller).pipe(
      Effect.onExit((exit) =>
        Effect.suspend(() => {
          starting.delete(config.name)

          return Deferred.done(
            deferred,
            Exit.hasInterrupts(exit)
              ? Exit.fail(new PreviewHost.PreviewError({ message: `Starting ${config.name} was cancelled; start it again.` }))
              : exit,
          )
        }),
      ),
    )
  })

  const find = (name: string) => {
    const entry = running.get(name)

    return entry
      ? Effect.succeed(entry)
      : Effect.fail(new PreviewHost.PreviewError({ message: `No dev server named "${name}" is running.` }))
  }

  return {
    checkEnabled: input.checkEnabled ?? (() => Effect.succeed(true)),
    start,
    list: () => Effect.sync(() => [...running.values()].map((entry) => entry.server)),
    logs: (name: string, lines = DEFAULT_LOG_LINES) =>
      Effect.gen(function* () {
        const entry = yield* find(name)

        if (!entry.process)
          return yield* new PreviewHost.PreviewError({ message: `${name} was not started by Krnl, so its logs are not here.` })

        return tail(yield* entry.process.output(), Math.min(Math.max(1, lines), MAX_LOG_LINES))
      }),
    stop: (name: string) =>
      Effect.gen(function* () {
        const entry = yield* find(name)

        if (!entry.process)
          return yield* new PreviewHost.PreviewError({ message: `${name} was not started by Krnl; stop it where it runs.` })
        yield* entry.process.stop
        yield* forget(name)
      }),
  } satisfies PreviewHost.Interface
}) satisfies (input: Input) => Effect.Effect<PreviewHost.Interface, never, Scope.Scope>

const OUTPUT_TAIL_BYTES = 64 * 1024

/** Runs dev servers as Shell commands (no timeout), so they stream to a captured file and stop with the server. */
export const spawnWithShell = Effect.gen(function* () {
  const shell = yield* Shell.Service

  const spawn: Spawn = (input) =>
    shell.create({ command: input.command, cwd: input.cwd, metadata: { source: "preview" } }).pipe(
      Effect.mapError((cause) => new PreviewHost.PreviewError({ message: `Could not start ${input.command}: ${String(cause)}` })),
      Effect.map(
        (info): Process => ({
          exited: shell.wait(info.id).pipe(
            Effect.map((done) => done.exit ?? -1),
            Effect.orElseSucceed(() => -1),
          ),
          output: () =>
            shell.output(info.id, { limit: 1 }).pipe(
              Effect.flatMap((first) =>
                shell.output(info.id, { cursor: Math.max(0, first.size - OUTPUT_TAIL_BYTES), limit: OUTPUT_TAIL_BYTES }),
              ),
              Effect.map((page) => page.output),
              Effect.orElseSucceed(() => ""),
            ),
          stop: shell.stop(info.id, "killed").pipe(Effect.ignore),
        }),
      ),
    )

  return spawn
})

const connects = (port: number, host: string) =>
  Effect.callback<boolean>((resume) => {
    const socket = net.connect({ port, host })
    const done = (open: boolean) => {
      socket.destroy()
      resume(Effect.succeed(open))
    }

    socket.setTimeout(500, () => done(false))
    socket.once("connect", () => done(true))
    socket.once("error", () => done(false))

    return Effect.sync(() => socket.destroy())
  })

/** Whether something accepts connections on `port`, on IPv4 or IPv6 localhost. */
export const portOpen = (port: number) =>
  connects(port, "127.0.0.1").pipe(Effect.flatMap((open) => (open ? Effect.succeed(true) : connects(port, "::1"))))
