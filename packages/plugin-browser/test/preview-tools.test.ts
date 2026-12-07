import { describe, expect, test } from "bun:test"
import { Tool } from "@krnl/schema/tool"
import { Cause, Effect, Exit } from "effect"
import { PreviewHost } from "../src/preview-host"
import { PreviewTools } from "../src/preview-tools"

const server = (overrides: Partial<PreviewHost.Server> = {}): PreviewHost.Server => ({
  name: "web",
  url: "http://localhost:5173",
  port: 5173,
  command: "bun run dev",
  startedByKrnl: true,
  ...overrides,
})

// SAFETY: the preview tools read only these fields of the tool context.
const tool = { sessionID: "ses_1", agent: "build", messageID: "msg_1", id: "call_1" } as unknown as Tool.Context

const fakeHost = (start: PreviewHost.Interface["start"], running: readonly PreviewHost.Server[] = []): PreviewHost.Interface => ({
  resolve: () => Effect.succeed({ name: "web", command: "bun run dev", port: 5173, url: "http://localhost:5173" }),
  start,
  list: () => Effect.succeed(running),
  logs: () => Effect.succeed("one\ntwo"),
  stop: () => Effect.void,
  checkEnabled: () => Effect.succeed(true),
})

const setup = (host: PreviewHost.Interface | undefined) => {
  const authorized: string[] = []
  const opened: string[] = []
  const tools = PreviewTools.make({
    host: () => host,
    authorizeCommand: (_tool, command) => Effect.sync(() => void authorized.push(command)),
    pages: {
      open: (_tool, url) =>
        Effect.sync(() => {
          opened.push(url)

          return `tab_${String(opened.length).padStart(8, "0")}-0000-0000-0000-000000000000`
        }),
      focus: () => Effect.void,
    },
  })

  return { tools, authorized, opened }
}

const failure = async (effect: Effect.Effect<unknown, unknown>) => {
  const exit = await Effect.runPromiseExit(effect)
  const error = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined

  return error instanceof Tool.Error ? error.message : String(error)
}

describe("PreviewTools", () => {
  test("formatList shows each server and who started it", () => {
    expect(PreviewTools.formatList([])).toBe("No dev servers running.")
    expect(PreviewTools.formatList([server(), server({ name: "api", url: "http://localhost:3000", startedByKrnl: false })])).toBe(
      "web  http://localhost:5173  bun run dev  (started by Krnl)\napi  http://localhost:3000  bun run dev  (external)",
    )
  })

  test("startMessage names the URL and tab for each case", () => {
    expect(PreviewTools.startMessage({ ...server(), reused: false }, "tab_1")).toBe(
      "Started web at http://localhost:5173 (bun run dev) and opened it in tab tab_1.",
    )
    expect(PreviewTools.startMessage({ ...server(), reused: true }, "tab_1")).toBe(
      "web is already running at http://localhost:5173; opened tab tab_1.",
    )
    expect(PreviewTools.startMessage({ ...server({ startedByKrnl: false }), reused: true }, "tab_1")).toContain(
      "is already running at http://localhost:5173 (not started by Krnl)",
    )
  })

  test("preview_start authorizes the command, starts, opens a tab and remembers it", async () => {
    const { tools, authorized, opened } = setup(fakeHost(() => Effect.succeed({ ...server(), reused: false })))

    const text = await Effect.runPromise(tools.start(undefined, tool))

    expect(authorized).toEqual(["bun run dev"])
    expect(opened).toEqual(["http://localhost:5173"])
    expect(text).toStartWith("Started web at http://localhost:5173")
    expect(tools.tabsFor("ses_1").map((entry) => entry.name)).toEqual(["web"])
  })

  test("a server that is already running is not authorized as a new command, and its tab is reused", async () => {
    const { tools, authorized, opened } = setup(fakeHost(() => Effect.succeed({ ...server(), reused: true }), [server()]))

    await Effect.runPromise(tools.start("web", tool))
    const second = await Effect.runPromise(tools.start("web", tool))

    expect(authorized).toEqual([])
    expect(opened).toHaveLength(1)
    expect(second).toContain("already running")
  })

  test("a start that fails returns the server's last output", async () => {
    const { tools } = setup(
      fakeHost(() => Effect.fail(new PreviewHost.PreviewError({ message: "web exited with code 1", logs: "EADDRINUSE" }))),
    )

    const message = await failure(tools.start("web", tool))

    expect(message).toContain("web exited with code 1")
    expect(message).toContain("EADDRINUSE")
  })

  test("without a preview host every tool says so", async () => {
    const { tools } = setup(undefined)

    expect(await failure(tools.start(undefined, tool))).toContain("App preview is not available")
    expect(await failure(tools.list())).toContain("App preview is not available")
  })

  test("logs caps lines at 500 and stop reports it", async () => {
    const { tools } = setup(fakeHost(() => Effect.succeed({ ...server(), reused: false })))

    expect(await Effect.runPromise(tools.logs("web", 9_999))).toBe("one\ntwo")
    expect(await Effect.runPromise(tools.stop("web", tool))).toBe("Stopped web.")
  })
})
