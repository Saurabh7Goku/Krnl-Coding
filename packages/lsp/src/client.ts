import { spawn, type ChildProcess } from "node:child_process"
import { createDecoder, encodeMessage } from "./framing.js"
import { languageId } from "./servers.js"
import { fromUri, toUri } from "./uri.js"
import type { Resolved } from "./which.js"

export type Position = { line: number; character: number }
export type Range = { start: Position; end: Position }
export type Location = { uri: string; range: Range }
export type Diagnostic = { range: Range; severity?: number; message: string; source?: string; code?: string | number }

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }

type Incoming = {
  id?: number | string | null
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number; message: string }
}

const isIncoming = (value: unknown): value is Incoming => typeof value === "object" && value !== null

const REQUEST_TIMEOUT_MS = 15_000

export class LspError extends Error {}

/**
 * One running language server: JSON-RPC over the process's stdio, the initialize handshake and
 * full-text document sync. Server-to-client requests get minimal, valid answers so servers never stall.
 */
export class LspClient {
  readonly diagnostics = new Map<string, Diagnostic[]>()
  capabilities: { [key: string]: unknown } = {}
  private process: ChildProcess | undefined
  private nextId = 1
  private pending = new Map<number, Pending>()
  private versions = new Map<string, number>()
  private texts = new Map<string, string>()
  private diagnosticWaiters = new Map<string, (() => void)[]>()
  /** URIs whose latest text the server has not published diagnostics for yet. */
  private stale = new Set<string>()
  private exited: string | undefined
  stderr = ""

  constructor(
    readonly options: {
      resolved: NonNullable<Resolved>
      root: string
      env?: { readonly [key: string]: string }
      initialization?: { readonly [key: string]: unknown }
      onExit?: (reason: string) => void
    },
  ) {}

  get alive() {
    return this.process !== undefined && this.exited === undefined
  }

  get exitReason() {
    return this.exited
  }

  async start() {
    const { resolved, root } = this.options
    const child = spawn(resolved.file, resolved.args, {
      cwd: root,
      env: { ...process.env, ...this.options.env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: resolved.windowsVerbatimArguments,
    })
    this.process = child
    const decode = createDecoder((message) => this.receive(message))
    child.stdout?.on("data", (chunk: Uint8Array) => decode(chunk))
    child.stderr?.on("data", (chunk: Uint8Array) => {
      // Keep only the tail: it is for the "why did it fail" line in the UI.
      this.stderr = (this.stderr + new TextDecoder().decode(chunk)).slice(-4000)
    })
    child.on("error", (error) => this.fail(error.message))
    // Writing to a server that just died raises EPIPE here; the exit handler reports why.
    child.stdin?.on("error", () => {})
    child.on("exit", (code, signal) => this.fail(`exited (${signal ?? `code ${code}`})${this.lastStderrLine()}`))

    const result = await this.request("initialize", {
      processId: process.pid,
      rootUri: toUri(root),
      workspaceFolders: [{ uri: toUri(root), name: "workspace" }],
      initializationOptions: this.options.initialization,
      capabilities: {
        textDocument: {
          synchronization: { didSave: true, dynamicRegistration: false },
          completion: {
            completionItem: { snippetSupport: false, documentationFormat: ["markdown", "plaintext"], labelDetailsSupport: true },
          },
          hover: { contentFormat: ["markdown", "plaintext"] },
          signatureHelp: { signatureInformation: { documentationFormat: ["markdown", "plaintext"] } },
          definition: { linkSupport: false },
          references: {},
          publishDiagnostics: { relatedInformation: false },
        },
        workspace: { workspaceFolders: true, configuration: true },
      },
    })
    this.capabilities = isIncoming(result) && "capabilities" in result ? (result.capabilities as { [key: string]: unknown }) : {}
    this.notify("initialized", {})
  }

  private lastStderrLine() {
    const line = this.stderr.trim().split(/\r?\n/).at(-1)

    return line ? `: ${line.slice(0, 200)}` : ""
  }

  private fail(reason: string) {
    if (this.exited !== undefined) return
    this.exited = reason

    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new LspError(reason))
    }

    this.pending.clear()
    this.options.onExit?.(reason)
  }

  private write(message: object) {
    if (!this.alive) throw new LspError(this.exited ?? "language server is not running")
    this.process?.stdin?.write(encodeMessage(message))
  }

  request(method: string, params: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<unknown> {
    const id = this.nextId++

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new LspError(`${method} timed out after ${timeoutMs / 1000}s`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })

      try {
        this.write({ jsonrpc: "2.0", id, method, params })
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error)
      }
    })
  }

  notify(method: string, params: unknown) {
    this.write({ jsonrpc: "2.0", method, params })
  }

  private receive(raw: unknown) {
    if (!isIncoming(raw)) return

    if (raw.method === undefined && typeof raw.id === "number") {
      const pending = this.pending.get(raw.id)

      if (!pending) return
      clearTimeout(pending.timer)
      this.pending.delete(raw.id)

      if (raw.error) pending.reject(new LspError(raw.error.message))
      else pending.resolve(raw.result)

      return
    }

    if (raw.method === "textDocument/publishDiagnostics") {
      const params = raw.params as { uri: string; diagnostics: Diagnostic[] }
      // Servers spell the same file differently (c%3A vs c:); key everything by our own spelling.
      const uri = toUri(fromUri(params.uri))
      this.diagnostics.set(uri, params.diagnostics)
      this.stale.delete(uri)
      const waiters = this.diagnosticWaiters.get(uri) ?? []
      this.diagnosticWaiters.delete(uri)
      waiters.forEach((wake) => wake())

      return
    }

    // A request from the server: answer so it does not wait forever.
    if (raw.method !== undefined && raw.id !== undefined && raw.id !== null) {
      const items = raw.method === "workspace/configuration" ? (raw.params as { items?: unknown[] }).items : undefined
      const result = items ? items.map(() => null) : null
      this.write({ jsonrpc: "2.0", id: raw.id, result })
    }
  }

  /** Opens or updates a document with its full text. Returns the URI. */
  sync(file: string, text: string): string {
    const uri = toUri(file)

    if (this.texts.get(uri) === text) return uri
    const version = (this.versions.get(uri) ?? 0) + 1
    this.versions.set(uri, version)
    this.texts.set(uri, text)
    this.stale.add(uri)

    if (version === 1) this.notify("textDocument/didOpen", { textDocument: { uri, languageId: languageId(file), version, text } })
    else this.notify("textDocument/didChange", { textDocument: { uri, version }, contentChanges: [{ text }] })

    return uri
  }

  isOpen(file: string) {
    return this.texts.has(toUri(file))
  }

  /** Whether diagnostics for this URI describe the latest text sent. */
  diagnosticsCurrent(uri: string) {
    return this.diagnostics.has(uri) && !this.stale.has(uri)
  }

  /** Whether the server already has exactly this text for the file. */
  hasText(file: string, text: string) {
    return this.texts.get(toUri(file)) === text
  }

  /** Resolves when the server next publishes diagnostics for this URI, or after the timeout. */
  waitForDiagnostics(uri: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs)
      const list = this.diagnosticWaiters.get(uri) ?? []
      list.push(() => {
        clearTimeout(timer)
        resolve()
      })
      this.diagnosticWaiters.set(uri, list)
    })
  }

  async stop() {
    if (!this.alive) return

    try {
      await this.request("shutdown", null, 2000)
      this.notify("exit", null)
    } catch {
      // A server that will not shut down cleanly is killed below.
    }

    this.process?.kill()
    this.fail("stopped")
  }
}
