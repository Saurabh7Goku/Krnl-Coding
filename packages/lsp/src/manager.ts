import { readFileSync } from "node:fs"
import path from "node:path"
import { LspClient, type Diagnostic, type Location, type Position } from "./client.js"
import { resolveServers, serverFor, type LspConfig, type ServerDef } from "./servers.js"
import { fromUri, toUri } from "./uri.js"
import { resolveCommand, type Resolved } from "./which.js"

export type ServerStatus = {
  id: string
  name: string
  extensions: readonly string[]
  command: string
  install: string
  state: "idle" | "starting" | "running" | "missing" | "disabled" | "failed"
  /** Why a server is missing, disabled or failed: shown greyed in the UI. */
  reason?: string
}

export type FileLocation = { path: string; line: number; character: number; endLine: number; endCharacter: number }

export type CompletionItem = {
  label: string
  kind?: number
  detail?: string
  documentation?: string
  insertText?: string
  sortText?: string
  filterText?: string
}

export type Hover = { contents: string }

export type Signature = { label: string; documentation?: string; activeParameter?: number; parameters: string[] }

export type FileDiagnostic = {
  line: number
  character: number
  endLine: number
  endCharacter: number
  severity: "error" | "warning" | "info" | "hint"
  message: string
  source?: string
}

const SEVERITY = ["error", "error", "warning", "info", "hint"] as const

const RESTART_WINDOW_MS = 5 * 60_000

const MAX_RESTARTS = 3

type Slot = {
  def: ServerDef
  disabled: boolean
  resolved: Resolved
  client?: LspClient
  starting?: Promise<LspClient>
  failures: number[]
  reason?: string
}

/** Markdown-ish text from the several shapes LSP uses for documentation and hover contents. */
export function markupText(value: unknown): string {
  if (value === null || value === undefined) return ""

  if (typeof value === "string") return value

  if (Array.isArray(value)) return value.map(markupText).filter(Boolean).join("\n\n")

  if (typeof value === "object" && "value" in value) {
    const language = "language" in value && typeof value.language === "string" ? value.language : undefined
    const text = String(value.value)

    return language ? "```" + language + "\n" + text + "\n```" : text
  }

  return ""
}

function toFileLocation(location: Location | { targetUri: string; targetSelectionRange: Location["range"] }): FileLocation {
  const uri = "targetUri" in location ? location.targetUri : location.uri
  const range = "targetUri" in location ? location.targetSelectionRange : location.range

  return {
    path: fromUri(uri),
    line: range.start.line,
    character: range.start.character,
    endLine: range.end.line,
    endCharacter: range.end.character,
  }
}

function toFileDiagnostic(diagnostic: Diagnostic): FileDiagnostic {
  return {
    line: diagnostic.range.start.line,
    character: diagnostic.range.start.character,
    endLine: diagnostic.range.end.line,
    endCharacter: diagnostic.range.end.character,
    severity: SEVERITY[diagnostic.severity ?? 1] ?? "error",
    message: diagnostic.message,
    source: diagnostic.source,
  }
}

const asArray = <T>(value: unknown): T[] => {
  if (Array.isArray(value)) return value

  return value ? [value as T] : []
}

/**
 * One project's language servers. Servers start on first use for their language and stop after
 * `idleMs` without requests. A server that keeps crashing is left `failed` (with the reason) after
 * three crashes in five minutes rather than restarted forever.
 */
export function createManager(options: {
  root: string
  config?: LspConfig
  idleMs?: number
  resolve?: (command: readonly string[], options: { root: string }) => Resolved
}) {
  const root = path.resolve(options.root)
  const resolve = options.resolve ?? resolveCommand
  const slots: Slot[] = resolveServers(options.config).map(({ def, disabled }) => ({
    def,
    disabled,
    resolved: disabled ? undefined : resolve(def.command, { root }),
    failures: [],
  }))
  const idleMs = options.idleMs ?? 10 * 60_000
  let idleTimer: ReturnType<typeof setTimeout> | undefined

  const touchIdle = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => void stopAll(), idleMs)
    // Never keep the process alive just for the idle timer.
    idleTimer.unref?.()
  }

  const stateOf = (slot: Slot): ServerStatus["state"] => {
    if (slot.disabled) return "disabled"

    if (!slot.resolved) return "missing"

    if (slot.client?.alive) return "running"

    if (slot.starting) return "starting"

    return slot.reason ? "failed" : "idle"
  }

  const reasonOf = (slot: Slot) => {
    if (slot.disabled) return "Turned off in the lsp settings."

    if (!slot.resolved)
      return `${slot.def.command[0]} was not found on PATH${slot.def.install ? `. Install: ${slot.def.install}` : "."}`

    return slot.reason
  }

  function status(): ServerStatus[] {
    return slots.map((slot) => ({
      id: slot.def.id,
      name: slot.def.name,
      extensions: slot.def.extensions,
      command: slot.def.command.join(" "),
      install: slot.def.install,
      state: stateOf(slot),
      reason: reasonOf(slot),
    }))
  }

  const slotFor = (file: string) => serverFor(slots, file)

  async function start(slot: Slot): Promise<LspClient> {
    if (slot.client?.alive) return slot.client

    if (slot.starting) return slot.starting
    const now = Date.now()
    slot.failures = slot.failures.filter((time) => now - time < RESTART_WINDOW_MS)

    if (slot.failures.length >= MAX_RESTARTS) throw new Error(`${slot.def.name} keeps crashing: ${slot.reason ?? "unknown error"}`)

    if (!slot.resolved) throw new Error(reasonOf(slot))
    const client = new LspClient({
      resolved: slot.resolved,
      root,
      env: slot.def.env,
      initialization: slot.def.initialization,
      onExit: (reason) => {
        if (reason === "stopped") return
        slot.failures.push(Date.now())
        slot.reason = reason
      },
    })
    slot.starting = client
      .start()
      .then(() => {
        slot.client = client
        slot.reason = undefined

        return client
      })
      .catch((error: unknown) => {
        slot.reason = error instanceof Error ? error.message : String(error)
        slot.failures.push(Date.now())
        void client.stop()
        throw error
      })
      .finally(() => {
        slot.starting = undefined
      })

    return slot.starting
  }

  /** The running client for this file, starting it when needed; undefined when no server handles the file. */
  async function clientFor(file: string): Promise<LspClient | undefined> {
    const slot = slotFor(file)

    if (!slot || !slot.resolved) return undefined
    touchIdle()

    return start(slot)
  }

  /** Whether some enabled, installed server handles this file. */
  function handles(file: string) {
    return slotFor(file)?.resolved !== undefined
  }

    /** Whether a server for this file is running right now (no start). */
  function isRunning(file: string) {
    return slotFor(file)?.client?.alive === true
  }

  const absolute = (file: string) => path.resolve(root, file)

  /** Makes sure the server has the file: editor text when given, else what is on disk. */
  async function open(file: string, text?: string) {
    const client = await clientFor(file)

    if (!client) return undefined
    const full = absolute(file)

    if (text !== undefined) client.sync(full, text)
    else if (!client.isOpen(full)) client.sync(full, readFileSync(full, "utf8"))

    return { client, uri: toUri(full) }
  }

  const position = (uri: string, at: Position) => ({ textDocument: { uri }, position: at })

  return {
    root,
    status,
    isRunning,
    handles,
    clientFor,

    async sync(file: string, text: string) {
      await open(file, text)
    },

    async completion(file: string, at: Position, text?: string): Promise<CompletionItem[]> {
      const opened = await open(file, text)

      if (!opened) return []
      const result = await opened.client.request("textDocument/completion", position(opened.uri, at))
      const items = Array.isArray(result) ? result : asArray<{ items: unknown[] }>(result)[0]?.items ?? []

      return items.slice(0, 200).map((raw) => {
        const item = raw as CompletionItem & { documentation?: unknown; textEdit?: { newText?: string } }

        return {
          label: item.label,
          kind: item.kind,
          detail: item.detail,
          documentation: markupText(item.documentation) || undefined,
          insertText: item.textEdit?.newText ?? item.insertText,
          sortText: item.sortText,
          filterText: item.filterText,
        }
      })
    },

    async hover(file: string, at: Position, text?: string): Promise<Hover | undefined> {
      const opened = await open(file, text)

      if (!opened) return undefined
      const result = (await opened.client.request("textDocument/hover", position(opened.uri, at))) as { contents?: unknown } | null
      const contents = markupText(result?.contents)

      return contents ? { contents } : undefined
    },

    async signature(file: string, at: Position, text?: string): Promise<Signature | undefined> {
      const opened = await open(file, text)

      if (!opened) return undefined
      const result = (await opened.client.request("textDocument/signatureHelp", position(opened.uri, at))) as {
        signatures?: { label: string; documentation?: unknown; parameters?: { label: string | [number, number] }[] }[]
        activeSignature?: number
        activeParameter?: number
      } | null
      const signature = result?.signatures?.[result.activeSignature ?? 0]

      if (!signature) return undefined

      return {
        label: signature.label,
        documentation: markupText(signature.documentation) || undefined,
        activeParameter: result?.activeParameter,
        parameters: (signature.parameters ?? []).map((parameter) =>
          typeof parameter.label === "string" ? parameter.label : signature.label.slice(parameter.label[0], parameter.label[1]),
        ),
      }
    },

    async definition(file: string, at: Position, text?: string): Promise<FileLocation[]> {
      const opened = await open(file, text)

      if (!opened) return []
      const result = await opened.client.request("textDocument/definition", position(opened.uri, at))

      return asArray<Location>(result).map(toFileLocation)
    },

    async references(file: string, at: Position, text?: string): Promise<FileLocation[]> {
      const opened = await open(file, text)

      if (!opened) return []
      const result = await opened.client.request("textDocument/references", {
        ...position(opened.uri, at),
        context: { includeDeclaration: false },
      })

      return asArray<Location>(result).map(toFileLocation)
    },

    /**
     * Diagnostics for a file. With `fromDisk`, re-reads the file (after an agent edit) and waits up to
     * `waitMs` for the server to publish. Without a server for the file the result is empty.
     */
    async diagnostics(file: string, options: { waitMs?: number; fromDisk?: boolean; text?: string } = {}): Promise<FileDiagnostic[]> {
      const client = await clientFor(file)

      if (!client) return []
      const full = absolute(file)
      const uri = toUri(full)
      const text = options.text ?? (options.fromDisk || !client.isOpen(full) ? readFileSync(full, "utf8") : undefined)
      const unchanged = text === undefined || client.hasText(full, text)

      // Already-known diagnostics answer at once when nothing changed.
      if (unchanged && client.diagnosticsCurrent(uri)) return (client.diagnostics.get(uri) ?? []).map(toFileDiagnostic)
      const wait = client.waitForDiagnostics(uri, options.waitMs ?? 3000)

      if (text !== undefined) client.sync(full, text)
      await wait

      return (client.diagnostics.get(uri) ?? []).map(toFileDiagnostic)
    },

    shutdown: stopAll,
  }

  async function stopAll() {
    clearTimeout(idleTimer)
    await Promise.all(slots.map((slot) => slot.client?.stop()))

    for (const slot of slots) slot.client = undefined
  }
}

export type LspManager = ReturnType<typeof createManager>
