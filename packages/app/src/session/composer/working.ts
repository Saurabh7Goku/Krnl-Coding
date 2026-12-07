import type { JsonValue, SessionMessageInfo } from "@krnl/client/promise"

/** What the agent is doing right now, for the working bar above the composer. */
export type WorkingActivity = {
  /** Present tense, short: "Editing store.ts", "Running bun test", "Thinking". */
  label: string
  /** What the label is about, for the tooltip: a full path or command. */
  detail?: string
  kind: "think" | "write" | "read" | "edit" | "search" | "run" | "web" | "agent" | "plan" | "tool" | "wait"
  /** Tool calls finished in this turn. */
  steps: number
  /** When the turn started (the user's message), for the elapsed time. */
  since?: number
}

/** A tool call's input fields as text, by name: what the bar needs from any tool's arguments. */
export type ToolFields = ReadonlyMap<string, string>

/** The scalar fields of a running tool's input. */
export function toolFields(input: { readonly [key: string]: JsonValue }): ToolFields {
  return new Map(
    Object.entries(input).flatMap(([key, value]) =>
      value === null || Array.isArray(value) || value instanceof Object ? [] : [[key, String(value)] as const],
    ),
  )
}

const baseName = (value: string) => value.split(/[\\/]/).filter(Boolean).at(-1) ?? value

const text = (input: ToolFields, ...keys: string[]) => {
  for (const key of keys) {
    const value = input.get(key)

    if (value?.trim()) return value
  }

  return undefined
}

const clip = (value: string, max = 48) => {
  const line = value.split("\n")[0]?.trim() ?? ""

  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** A tool's streaming input is JSON still being written; read what has arrived so far. */
function partialInput(raw: string): ToolFields {
  return new Map([...raw.matchAll(/"(\w+)"\s*:\s*"((?:[^"\\]|\\.)*)/g)].map((match) => [match[1] ?? "", match[2] ?? ""] as const))
}

const EDIT = new Set(["edit", "write", "patch", "apply_patch", "multiedit"])

const READ = new Set(["read", "code_snippet", "code_outline"])

const SEARCH = new Set(["grep", "glob", "list", "code_find", "code_callers", "code_callees", "code_impact", "code_map"])

const RUN = new Set(["shell", "bash"])

const WEB = new Set(["webfetch", "websearch"])

const AGENT = new Set(["subagent", "task", "agent"])

const PLAN = new Set(["todowrite", "todo", "plan"])

/** The label for one tool call, from its name and what its input names. */
export function describeTool(name: string, input: ToolFields): Omit<WorkingActivity, "steps" | "since"> {
  const file = text(input, "path", "filePath", "file", "target")

  if (EDIT.has(name)) return { kind: "edit", label: file ? `Editing ${baseName(file)}` : "Editing files", detail: file }

  if (READ.has(name)) return { kind: "read", label: file ? `Reading ${baseName(file)}` : "Reading files", detail: file }

  if (SEARCH.has(name)) {
    const query = text(input, "pattern", "query", "target")

    return { kind: "search", label: query ? `Searching for ${clip(query, 32)}` : "Searching the code", detail: query }
  }

  if (RUN.has(name)) {
    const command = text(input, "command", "cmd", "description")

    return { kind: "run", label: command ? `Running ${clip(command)}` : "Running a command", detail: command }
  }

  if (WEB.has(name)) {
    const target = text(input, "url", "query")

    return { kind: "web", label: target ? `Looking up ${clip(target, 40)}` : "Searching the web", detail: target }
  }

  if (AGENT.has(name)) {
    const task = text(input, "description", "prompt")

    return { kind: "agent", label: task ? `Delegating: ${clip(task, 40)}` : "Working with a subagent", detail: task }
  }

  if (PLAN.has(name)) return { kind: "plan", label: "Updating the plan" }

  if (name === "question") return { kind: "wait", label: "Waiting for your answer" }

  if (name === "preview_start") return { kind: "run", label: "Starting the app" }

  if (name === "preview_stop") return { kind: "run", label: "Stopping the app" }

  if (name === "preview_logs") return { kind: "read", label: "Reading the app's logs" }

  if (name === "preview_list") return { kind: "read", label: "Listing running apps" }

  return { kind: "tool", label: `Using ${name.replaceAll("_", " ")}` }
}

/**
 * The current step of a working session: the tool running now, else the text or thought being written, counted
 * from the turn's last user message. Undefined when the transcript has no turn yet.
 */
export function describeActivity(messages: readonly SessionMessageInfo[]): WorkingActivity | undefined {
  const lastUser = messages.findLastIndex((message) => message.type === "user")
  const turn = messages.slice(lastUser + 1)
  const since = lastUser >= 0 ? messages[lastUser]?.time.created : turn[0]?.time.created
  const parts = turn.flatMap((message) => (message.type === "assistant" ? message.content : []))
  const steps = parts.filter((part) => part.type === "tool" && (part.state.status === "completed" || part.state.status === "error")).length

  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index]

    if (part?.type !== "tool") continue

    if (part.state.status === "running") return { ...describeTool(part.name, toolFields(part.state.input)), steps, since }

    if (part.state.status === "streaming") return { ...describeTool(part.name, partialInput(part.state.input)), steps, since }

    break
  }

  const last = parts.at(-1)

  if (last?.type === "reasoning" && !last.time?.completed) return { kind: "think", label: "Thinking", steps, since }

  if (last?.type === "text") return { kind: "write", label: "Writing the answer", steps, since }

  if (lastUser < 0 && turn.length === 0) return undefined

  return { kind: "think", label: steps > 0 ? "Deciding the next step" : "Starting", steps, since }
}

/** A dev server the agent started with preview_start, for the chip in the working bar. */
export type RunningPreview = { name: string; url: string }

// preview_start's reply always begins "Started <name> at <url>" or "<name> is already running at <url>".
const STARTED = /^(?:Started )?(\S+?) (?:is already running )?at (https?:\/\/[^\s;,)]+)/

/** The server from the latest completed preview_start, unless a later preview_stop stopped it. */
export function describePreview(messages: readonly SessionMessageInfo[]): RunningPreview | undefined {
  let current: RunningPreview | undefined

  for (const message of messages) {
    if (message.type !== "assistant") continue

    for (const part of message.content) {
      if (part.type !== "tool" || part.state.status !== "completed") continue
      const output = part.state.content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n")

      if (part.name === "preview_start") {
        const match = STARTED.exec(output.trim())

        if (match?.[1] && match[2]) current = { name: match[1], url: match[2].replace(/\.$/, "") }
      }

      if (part.name === "preview_stop" && current?.name === toolFields(part.state.input).get("name")) current = undefined
    }
  }

  return current
}

/** `42s`, `3m 05s`, `1h 02m`. */
export function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))

  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)

  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`

  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`
}
