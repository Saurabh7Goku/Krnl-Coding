import { readFile } from "node:fs/promises"
import path from "node:path"
import { row, transaction } from "./db.js"
import type { Store } from "./store.js"

/** A reference a language server reported: project-relative path, 0-based line. */
export type FoundReference = { path: string; line: number }

/**
 * Asks the project's language server where a symbol is used. `undefined` means no server could answer (none
 * installed for the language, or it failed), so the name-based links stay as they are.
 */
export type ReferenceFinder = (
  file: string,
  position: { line: number; character: number },
) => Promise<readonly FoundReference[] | undefined>

export type Verification = "exact" | "unavailable"

type Located = { id: number; name: string; path: string; start_line: number; end_line: number; kind: string }

const verifiedKey = (id: number) => `verified:${id}`

/**
 * Replaces the name-based `calls` links into `symbolId` with what the language server knows: links it confirms
 * become `exact`, links it does not are dropped (another symbol with the same name), and calls it finds that
 * name matching missed are added as `exact`. Kept until the graph is next resolved, so each symbol is asked once.
 */
export async function verifyCallers(input: {
  store: Store
  root: string
  symbolId: number
  references: ReferenceFinder
}): Promise<Verification> {
  const db = input.store.db
  const resolvedAt = row<{ value: string }>(db.prepare("SELECT value FROM meta WHERE key = 'resolved_at'"))?.value ?? ""
  const done = row<{ value: string }>(db.prepare("SELECT value FROM meta WHERE key = ?"), verifiedKey(input.symbolId))

  if (done && done.value === resolvedAt) return "exact"
  const symbol = row<Located>(
    db.prepare(
      "SELECT n.id, n.name, f.path, n.start_line, n.end_line, n.kind FROM nodes n JOIN files f ON f.id = n.file_id WHERE n.id = ?",
    ),
    input.symbolId,
  )

  if (!symbol || symbol.kind === "file") return "unavailable"
  const absolute = path.join(input.root, symbol.path)
  const lines = await readFile(absolute, "utf8")
    .then((text) => text.split(/\r?\n/))
    .catch(() => undefined)

  if (!lines) return "unavailable"
  const position = namePosition(lines, symbol)

  if (!position) return "unavailable"
  const found = await input.references(absolute, position).catch(() => undefined)

  if (!found) return "unavailable"
  const sources = new Set<number>()
  const lineOf = new Map<number, number>()

  for (const reference of found) {
    // The definition itself, and recursive calls inside the symbol's own body, are not callers.
    if (reference.path === symbol.path && reference.line + 1 >= symbol.start_line && reference.line + 1 <= symbol.end_line)
      continue
    const source = enclosing(input.store, reference)

    if (source === undefined || !(await isCall(input.root, reference, symbol.name))) continue
    sources.add(source)

    if (!lineOf.has(source)) lineOf.set(source, reference.line + 1)
  }

  transaction(db, () => {
    db.prepare("DELETE FROM edges WHERE dst = ? AND kind = 'calls'").run(input.symbolId)
    const insert = db.prepare("INSERT INTO edges (src, dst, kind, confidence, line) VALUES (?, ?, 'calls', 'exact', ?)")

    for (const source of sources) insert.run(source, input.symbolId, lineOf.get(source) ?? 0)
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(verifiedKey(input.symbolId), resolvedAt)
  })

  return "exact"
}

/** Where the symbol's name sits in its definition: the first line of the span that contains it. */
function namePosition(lines: readonly string[], symbol: Located) {
  const pattern = new RegExp(`(?<![\\w$])${symbol.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`)

  for (let line = symbol.start_line - 1; line < Math.min(symbol.end_line, lines.length); line++) {
    const match = pattern.exec(lines[line] ?? "")

    if (match) return { line, character: match.index }
  }

  return undefined
}

/** The innermost symbol whose span holds the reference, else its file's node. */
function enclosing(store: Store, reference: FoundReference) {
  const line = reference.line + 1
  const inner = row<{ id: number }>(
    store.db.prepare(
      "SELECT n.id FROM nodes n JOIN files f ON f.id = n.file_id WHERE f.path = ? AND n.kind != 'file' AND n.start_line <= ? AND n.end_line >= ? ORDER BY (n.end_line - n.start_line) ASC LIMIT 1",
    ),
    reference.path,
    line,
    line,
  )

  if (inner) return inner.id

  return row<{ node_id: number }>(store.db.prepare("SELECT node_id FROM files WHERE path = ?"), reference.path)?.node_id
}

const sourceCache = new Map<string, Promise<string[] | undefined>>()

/** A reference counts as a call when the name is followed by `(`, or by type arguments then `(`. */
async function isCall(root: string, reference: FoundReference, name: string) {
  const key = path.join(root, reference.path)
  const pending =
    sourceCache.get(key) ??
    readFile(key, "utf8")
      .then((text) => text.split(/\r?\n/))
      .catch(() => undefined)
  sourceCache.set(key, pending)
  setTimeout(() => sourceCache.delete(key), 5000).unref?.()
  const text = (await pending)?.[reference.line] ?? ""
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

  return new RegExp(`(?<![\\w$])${escaped}\\s*(?:<[^()]*>)?\\s*\\(`).test(text)
}
