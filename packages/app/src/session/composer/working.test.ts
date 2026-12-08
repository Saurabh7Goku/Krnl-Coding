import { describe, expect, test } from "bun:test"
import type { SessionMessageInfo } from "@krnl/client/promise"
import { describeActivity, describePreview, describeTool, formatElapsed } from "./working"

// SAFETY: test fixtures carry only the fields describeActivity reads.
const user = (created: number) => ({ type: "user", id: `u${created}`, text: "go", time: { created } }) as SessionMessageInfo

// SAFETY: as above.
const assistant = (content: unknown[]) => ({ type: "assistant", id: "a", time: { created: 2 }, content }) as SessionMessageInfo

const done = (name: string) => ({ type: "tool", id: name, name, state: { status: "completed", input: {}, content: [] } })

describe("working activity", () => {
  test("names the running tool and counts finished steps since the last user message", () => {
    const activity = describeActivity([
      user(1),
      assistant([done("read"), done("grep")]),
      user(10),
      assistant([
        done("read"),
        { type: "tool", id: "e", name: "edit", state: { status: "running", input: { path: "src/app/store.ts" }, metadata: {} } },
      ]),
    ])

    expect(activity).toEqual({ kind: "edit", label: "Editing store.ts", detail: "src/app/store.ts", steps: 1, since: 10 })
  })

  test("reads a tool's input while it is still streaming", () => {
    const activity = describeActivity([
      user(1),
      assistant([{ type: "tool", id: "s", name: "shell", state: { status: "streaming", input: '{"command":"bun test src/edi' } }]),
    ])

    expect(activity?.label).toBe("Running bun test src/edi")
  })

  test("thinking, writing, and between steps", () => {
    expect(describeActivity([user(1), assistant([{ type: "reasoning", text: "hm" }])])?.label).toBe("Thinking")
    expect(describeActivity([user(1), assistant([{ type: "text", text: "Done" }])])?.label).toBe("Writing the answer")
    expect(describeActivity([user(1), assistant([done("read")])])?.label).toBe("Deciding the next step")
    expect(describeActivity([user(1)])?.label).toBe("Starting")
    expect(describeActivity([])).toBeUndefined()
  })

  test("tool labels", () => {
    expect(describeTool("grep", new Map([["pattern", "useCodeEditor"]])).label).toBe("Searching for useCodeEditor")
    expect(describeTool("webfetch", new Map([["url", "https://krnl-code.vercel.app"]])).label).toBe("Looking up https://krnl-code.vercel.app")
    expect(describeTool("question", new Map()).label).toBe("Waiting for your answer")
    expect(describeTool("mcp_linear_search", new Map()).label).toBe("Using mcp linear search")
  })

  test("elapsed time", () => {
    expect(formatElapsed(4_200)).toBe("4s")
    expect(formatElapsed(185_000)).toBe("3m 05s")
    expect(formatElapsed(3_720_000)).toBe("1h 02m")
  })
})

const finished = (name: string, input: Record<string, string>, text: string) => ({
  type: "tool",
  id: `${name}-${text.length}`,
  name,
  state: { status: "completed", input, content: [{ type: "text", text }] },
})

describe("running preview", () => {
  test("the latest preview_start names the server and its URL", () => {
    const started = finished("preview_start", {}, "Started web at http://localhost:5173 (bun run dev) and opened it in tab tab_1.")

    expect(describePreview([user(1), assistant([started])])).toEqual({ name: "web", url: "http://localhost:5173" })

    const reused = finished("preview_start", { name: "api" }, "api is already running at http://127.0.0.1:3000/; opened tab tab_2.")

    expect(describePreview([user(1), assistant([started, reused])])).toEqual({ name: "api", url: "http://127.0.0.1:3000/" })
  })

  test("a later preview_stop for that server clears it; none means no chip", () => {
    const started = finished("preview_start", {}, "Started web at http://localhost:5173 (bun run dev) and opened it in tab tab_1.")
    const stopped = finished("preview_stop", { name: "web" }, "Stopped web.")

    expect(describePreview([user(1), assistant([started]), user(2), assistant([stopped])])).toBeUndefined()
    expect(describePreview([user(1), assistant([done("read")])])).toBeUndefined()
  })

  test("preview tools have labels", () => {
    expect(describeTool("preview_start", new Map())).toEqual({ kind: "run", label: "Starting the app" })
    expect(describeTool("preview_logs", new Map()).label).toBe("Reading the app's logs")
  })
})
