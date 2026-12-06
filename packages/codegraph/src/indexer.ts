import { spawn } from "node:child_process"
import { watch as watchFs, type FSWatcher } from "node:fs"
import { readdir, readFile, stat } from "node:fs/promises"
import path from "node:path"
import type { createExtractor } from "./extract.js"
import { grammarFor, isTestPath } from "./languages.js"
import { hashText, type Store } from "./store.js"

export type IndexStatus = "idle" | "indexing" | "ready" | "error"

export type IndexState = {
  status: IndexStatus
  done: number
  total: number
  /** Files parsed in the last run (the rest were unchanged). */
  parsed: number
  message?: string
  startedAt?: number
  finishedAt?: number
}

type Extractor = ReturnType<typeof createExtractor>

/** Folders that hold dependencies, build output or caches, never the project's own code. */
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  "target",
  "vendor",
  "bin",
  "obj",
  ".next",
  ".nuxt",
  ".svelte-kit",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  ".turbo",
  ".cache",
  ".idea",
  ".vscode",
])

const GENERATED = /\.(min|bundle)\.[cm]?js$|\.gen\.[cm]?[jt]sx?$|\.generated\.|_pb2\.py$|\.pb\.go$|\.g\.cs$|\.designer\.cs$/i

export const MAX_FILE_BYTES = 512 * 1024

/** More source files than this means the folder is not one project (a home folder, a drive); indexing is refused. */
export const MAX_FILES = 60_000

/** Average line length past which a file is treated as minified. */
const MINIFIED_LINE = 400

const toPosix = (value: string) => value.replaceAll("\\", "/")

const inIgnoredDir = (relative: string) => relative.split("/").some((part) => IGNORED_DIRS.has(part))

/** Why a supported source file is not indexed, or undefined to index it. */
export function skipReason(relative: string, bytes: number, source?: string) {
  if (inIgnoredDir(relative)) return "vendored or build output"

  if (GENERATED.test(relative)) return "generated"

  if (bytes > MAX_FILE_BYTES) return `larger than ${MAX_FILE_BYTES / 1024} KB`

  if (source !== undefined) {
    const lines = source.split("\n").length

    if (source.length / lines > MINIFIED_LINE) return "minified"
  }

  return undefined
}

/** The project's files, as git sees them (tracked and untracked, without ignored ones), else by walking the tree. */
export async function listFiles(root: string): Promise<string[]> {
  const fromGit = await new Promise<string[] | undefined>((resolve) => {
    const child = spawn("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: root,
      windowsHide: true,
    })
    const chunks: Buffer[] = []
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk))
    child.on("error", () => resolve(undefined))
    child.on("close", (code) =>
      resolve(code === 0 ? Buffer.concat(chunks).toString("utf8").split("\0").filter(Boolean) : undefined),
    )
  })

  if (fromGit) return fromGit.map(toPosix)

  const found: string[] = []

  const walk = async (dir: string) => {
    const entries = await readdir(path.join(root, dir), { withFileTypes: true }).catch(() => [])

    for (const entry of entries) {
      const relative = dir ? `${dir}/${entry.name}` : entry.name

      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name) && !entry.name.startsWith(".")) await walk(relative)
      } else if (entry.isFile()) found.push(relative)
    }
  }

  await walk("")

  return found
}

/** Gives the event loop a turn every ~12 ms, so indexing a large project never freezes the server. */
function createYielder(budgetMs = 12) {
  let last = performance.now()

  return async () => {
    if (performance.now() - last < budgetMs) return
    await new Promise((resolve) => setTimeout(resolve, 0))
    last = performance.now()
  }
}

/**
 * Keeps one project's graph in step with its files: a full sync that parses only files whose content changed, and
 * targeted updates for paths a watcher or an edit reports. Runs one pass at a time; requests during a pass queue up.
 */
export function createIndexer(input: {
  root: string
  store: Store
  extractor: Extractor
  list?: (root: string) => Promise<string[]>
  onState?: (state: IndexState) => void
}) {
  let state: IndexState = { status: "idle", done: 0, total: 0, parsed: 0 }
  let running: Promise<void> | undefined
  let fullPending = false
  const pendingPaths = new Set<string>()

  const setState = (next: Partial<IndexState>) => {
    state = { ...state, ...next }
    input.onState?.(state)
  }

  /** Reads, parses and stores one file. Returns false when it was removed or skipped. */
  async function indexFile(relative: string, preloaded?: { size: number; source: string }) {
    const grammar = grammarFor(relative)

    if (!grammar) return false
    const absolute = path.join(input.root, relative)
    const info = preloaded ? { isFile: () => true, size: preloaded.size } : await stat(absolute).catch(() => undefined)

    if (!info?.isFile()) {
      input.store.removeFile(relative)

      return false
    }

    const early = skipReason(relative, info.size)

    if (early) {
      input.store.skip(relative, early)

      return false
    }

    const source = preloaded?.source ?? (await readFile(absolute, "utf8").catch(() => undefined))

    if (source === undefined) {
      input.store.removeFile(relative)

      return false
    }

    const late = skipReason(relative, info.size, source)

    if (late) {
      input.store.skip(relative, late)

      return false
    }

    try {
      const extraction = await input.extractor.extract(grammar, source)
      input.store.writeFile({ path: relative, source, grammar, isTest: isTestPath(relative), extraction })
    } catch (error) {
      input.store.writeFile({
        path: relative,
        source,
        grammar,
        isTest: isTestPath(relative),
        error: error instanceof Error ? error.message : String(error),
      })
    }

    return true
  }

  async function fullSync() {
    const startedAt = Date.now()
    setState({ status: "indexing", done: 0, total: 0, parsed: 0, startedAt, message: "Listing files" })
    const files = (await (input.list ?? listFiles)(input.root)).filter((file) => grammarFor(file) && !inIgnoredDir(file))
    const stored = input.store.hashes()
    const known = new Set(stored.keys())
    const yieldNow = createYielder()
    let parsed = 0
    if (files.length > MAX_FILES) {
      setState({
        status: "error",
        total: files.length,
        message: `${files.length.toLocaleString("en")} source files is more than one project; open a project folder instead`,
      })

      return
    }

    setState({ total: files.length, message: undefined })

    for (const [index, relative] of files.entries()) {
      known.delete(relative)
      const absolute = path.join(input.root, relative)
      const info = await stat(absolute).catch(() => undefined)
      const reason = info ? skipReason(relative, info.size) : undefined

      if (info && !reason) {
        const source = await readFile(absolute, "utf8").catch(() => undefined)

        if (source === undefined) input.store.removeFile(relative)
        else if (stored.get(relative) !== hashText(source)) {
          await indexFile(relative, { size: info.size, source })
          parsed += 1
        }
      } else if (reason) input.store.skip(relative, reason)
      else input.store.removeFile(relative)

      if (index % 25 === 0) setState({ done: index + 1, parsed })
      await yieldNow()
    }

    // Files the store knows that are gone from the project.
    for (const relative of known) input.store.removeFile(relative)

    setState({ done: files.length, parsed, message: "Linking symbols" })
    await yieldNow()
    input.store.resolve()
    setState({ status: "ready", message: undefined, finishedAt: Date.now() })
  }

  async function updatePaths(paths: string[]) {
    const yieldNow = createYielder()
    let changed = false

    for (const relative of paths) {
      if (!grammarFor(relative)) continue
      await indexFile(relative)
      changed = true
      await yieldNow()
    }

    if (changed) {
      input.store.resolve()
      setState({ status: "ready", finishedAt: Date.now() })
    }
  }

  const drain = async () => {
    while (fullPending || pendingPaths.size > 0) {
      if (fullPending) {
        fullPending = false
        pendingPaths.clear()
        await fullSync()
        continue
      }

      const paths = [...pendingPaths]
      pendingPaths.clear()
      await updatePaths(paths)
    }
  }

  const kick = () => {
    if (running) return running

    running = drain()
      .catch((error) => setState({ status: "error", message: error instanceof Error ? error.message : String(error) }))
      .finally(() => {
        running = undefined
      })

    return running
  }

  /** Re-checks every file; only changed ones are parsed. */
  const sync = () => {
    fullPending = true

    return kick()
  }

  /** Re-indexes the given project-relative or absolute paths, for example after the agent edits them. */
  const update = (paths: readonly string[]) => {
    for (const entry of paths) {
      const relative = toPosix(path.isAbsolute(entry) ? path.relative(input.root, entry) : entry)

      if (!relative.startsWith("..") && !inIgnoredDir(relative)) pendingPaths.add(relative)
    }

    return kick()
  }

  /** Watches the project and re-indexes changed files after a short quiet period. Returns a function to stop. */
  function watch(debounceMs = 300) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const changed = new Set<string>()
    let watcher: FSWatcher | undefined

    try {
      watcher = watchFs(input.root, { recursive: true }, (_event, filename) => {
        if (!filename) return
        const relative = toPosix(filename.toString())

        if (!grammarFor(relative) || inIgnoredDir(relative)) return
        changed.add(relative)
        clearTimeout(timer)
        timer = setTimeout(() => {
          const paths = [...changed]
          changed.clear()
          void update(paths)
        }, debounceMs)
      })
    } catch {
      // Without a watcher the graph still refreshes on each sync and on agent edits.
    }

    return () => {
      clearTimeout(timer)
      watcher?.close()
    }
  }

  return { state: () => state, sync, update, watch, idle: () => running ?? Promise.resolve() }
}

export type Indexer = ReturnType<typeof createIndexer>
