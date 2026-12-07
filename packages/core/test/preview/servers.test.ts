import { afterEach, describe, expect, test } from "bun:test"
import { Cause, Deferred, Effect, Exit, Scope } from "effect"
import net from "node:net"
import { PreviewServers } from "@krnl/core/preview/servers"
import { PreviewHost } from "@krnl/plugin-browser/preview-host"
import type { ConfigPreview } from "@krnl/schema/config/preview"

const listeners: net.Server[] = []

afterEach(async () => {
  await Promise.all(listeners.splice(0).map((server) => new Promise((done) => server.close(done))))
})

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = address instanceof Object ? address.port : 0

      server.close(() => resolve(port))
    })
  })

const listen = (port: number) =>
  new Promise<void>((resolve) => {
    const server = net.createServer((socket) => socket.end())

    listeners.push(server)
    server.listen(port, "127.0.0.1", () => resolve())
  })

type Fake = { readonly command: string; stopped: boolean; readonly exit: Deferred.Deferred<number> }

/** A Spawn whose processes print `lines` and, unless `crash`, listen on `port` after a short delay. */
const fakeSpawn = (port: number, options: { crash?: boolean; lines?: readonly string[] } = {}) => {
  const spawned: Fake[] = []
  const spawn: PreviewServers.Spawn = (input) =>
    Effect.gen(function* () {
      const exit = yield* Deferred.make<number>()
      const fake: Fake = { command: input.command, stopped: false, exit }

      spawned.push(fake)

      if (options.crash) yield* Deferred.succeed(exit, 1).pipe(Effect.delay("100 millis"), Effect.forkDetach)
      else setTimeout(() => void listen(port), 300)

      return {
        exited: Deferred.await(exit),
        output: () => Effect.succeed((options.lines ?? ["starting", "ready"]).join("\n")),
        stop: Effect.sync(() => {
          fake.stopped = true
        }),
      }
    })

  return { spawn, spawned }
}

const setup = async (input: {
  servers?: readonly ConfigPreview.Server[]
  detected?: ConfigPreview.Server
  spawn: PreviewServers.Spawn
}) => {
  const scope = await Effect.runPromise(Scope.make())
  const host = await Effect.runPromise(
    PreviewServers.make({
      servers: () => Effect.succeed(input.servers ?? []),
      detect: () => Effect.succeed(input.detected),
      spawn: input.spawn,
      directory: process.cwd(),
      portOpen: PreviewServers.portOpen,
      readyTimeoutMs: 5_000,
    }).pipe(Scope.provide(scope)),
  )

  return { host, close: () => Effect.runPromise(Scope.close(scope, Exit.void)) }
}

const web = (port: number): ConfigPreview.Server => ({ name: "web", command: "bun run dev", port })

describe("PreviewServers", () => {
  test("starts a server, waits for its port, then reuses it", async () => {
    const port = await freePort()
    const fake = fakeSpawn(port)
    const { host, close } = await setup({ servers: [web(port)], spawn: fake.spawn })

    const first = await Effect.runPromise(host.start("web"))
    const second = await Effect.runPromise(host.start())

    expect(first).toMatchObject({ name: "web", url: `http://localhost:${port}`, reused: false, startedByKrnl: true })
    expect(second.reused).toBe(true)
    expect(fake.spawned).toHaveLength(1)
    await close()
  })

  test("a server that exits during startup fails fast with its logs", async () => {
    const port = await freePort()
    const fake = fakeSpawn(port, { crash: true, lines: ["error: port in use", "exit 1"] })
    const { host, close } = await setup({ servers: [web(port)], spawn: fake.spawn })
    const started = Date.now()

    const exit = await Effect.runPromiseExit(host.start("web"))
    const error = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined

    expect(Date.now() - started).toBeLessThan(2_000)
    expect(error instanceof PreviewHost.PreviewError ? error.logs : "").toContain("error: port in use")
    expect(await Effect.runPromise(host.list())).toHaveLength(0)
    await close()
  })

  test("a port already served by something else is reused, never started", async () => {
    const port = await freePort()
    const fake = fakeSpawn(port)

    await listen(port)
    const { host, close } = await setup({ servers: [web(port)], spawn: fake.spawn })

    expect(await Effect.runPromise(host.start("web"))).toMatchObject({ startedByKrnl: false, reused: true })
    expect(fake.spawned).toHaveLength(0)
    await close()
  })

  test("concurrent starts of one server share one process", async () => {
    const port = await freePort()
    const fake = fakeSpawn(port)
    const { host, close } = await setup({ servers: [web(port)], spawn: fake.spawn })

    const [a, b] = await Promise.all([Effect.runPromise(host.start("web")), Effect.runPromise(host.start("web"))])

    expect(fake.spawned).toHaveLength(1)
    expect(a.url).toBe(b.url)
    await close()
  })

  test("closing the scope stops every started server", async () => {
    const port = await freePort()
    const fake = fakeSpawn(port)
    const { host, close } = await setup({ servers: [web(port)], spawn: fake.spawn })

    await Effect.runPromise(host.start("web"))
    await close()
    expect(fake.spawned.map((item) => item.stopped)).toEqual([true])
  })

  test("logs returns the last lines; stop forgets the server", async () => {
    const port = await freePort()
    const fake = fakeSpawn(port, { lines: ["one", "two", "three"] })
    const { host, close } = await setup({ servers: [web(port)], spawn: fake.spawn })

    await Effect.runPromise(host.start("web"))
    expect(await Effect.runPromise(host.logs("web", 2))).toBe("two\nthree")
    await Effect.runPromise(host.stop("web"))
    expect(await Effect.runPromise(host.list())).toHaveLength(0)
    expect(fake.spawned[0]?.stopped).toBe(true)
    await close()
  })

  test("uses the detected server when none is configured, and says so when there is none", async () => {
    const port = await freePort()
    const fake = fakeSpawn(port)
    const detected = { name: "dev", command: "npm run dev", port, url: `http://localhost:${port}` }
    const found = await setup({ detected, spawn: fake.spawn })

    expect((await Effect.runPromise(found.host.start())).name).toBe("dev")
    await found.close()

    const none = await setup({ spawn: fake.spawn })
    const exit = await Effect.runPromiseExit(none.host.start())
    const error = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined

    expect(error).toBeInstanceOf(PreviewHost.PreviewError)
    expect(error instanceof PreviewHost.PreviewError ? error.message : "").toContain("No dev server configured or detected")
    await none.close()
  })
})
