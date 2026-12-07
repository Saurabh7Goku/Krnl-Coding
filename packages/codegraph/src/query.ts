import { row, rows, type SqlValue } from "./db.js"
import type { NodeKind } from "./languages.js"
import { pageRank } from "./rank.js"
import type { Confidence, EdgeKind, EdgeRow, NodeRow, NoteRow, Store } from "./store.js"

export type Symbol = Pick<NodeRow, "id" | "kind" | "name" | "qualified" | "path" | "start_line" | "end_line" | "signature">

const NODE_COLUMNS =
  "n.id, n.kind, n.name, n.qualified, f.path, n.start_line, n.end_line, n.signature, n.parent_id, n.file_id"

const CALL_LIKE: EdgeKind[] = ["calls"]

const DEPENDENCY: EdgeKind[] = ["calls", "imports", "inherits", "implements", "uses_type", "tests"]

/** `file:line` for a symbol, the shape every tool result carries. */
export const location = (symbol: Pick<Symbol, "path" | "start_line">) => `${symbol.path}:${symbol.start_line}`

/** Escapes a search into FTS5 prefix terms: `create ext` → `"create"* "ext"*`. */
const ftsQuery = (text: string) =>
  text
    .split(/[^\p{Letter}\p{Number}_]+/u)
    .filter(Boolean)
    .map((term) => `"${term.replaceAll('"', "")}"*`)
    .join(" ")

const placeholders = (count: number) => Array.from({ length: count }, () => "?").join(", ")

export function createQueries(store: Store) {
  const db = store.db

  const nodeById = (id: number) =>
    row<Symbol & { parent_id: number | null }>(
      db.prepare(`SELECT ${NODE_COLUMNS} FROM nodes n JOIN files f ON f.id = n.file_id WHERE n.id = ?`),
      id,
    )

  const nodesByIds = (ids: readonly number[]) =>
    ids.length === 0
      ? []
      : rows<Symbol>(
          db.prepare(`SELECT ${NODE_COLUMNS} FROM nodes n JOIN files f ON f.id = n.file_id WHERE n.id IN (${placeholders(ids.length)})`),
          ...ids,
        )

  /**
   * Symbols by name: exact names first, then prefix and fuzzy matches from the full-text index, then substrings.
   * `kind` narrows to one kind; files are found by name or path.
   */
  function find(input: { query: string; kind?: NodeKind; limit?: number }): Symbol[] {
    const limit = input.limit ?? 20
    const text = input.query.trim()

    if (!text) return []

    const kindClause = input.kind ? " AND n.kind = ?" : ""
    const kindParams: SqlValue[] = input.kind ? [input.kind] : []
    const found = new Map<number, Symbol>()

    const take = (list: Symbol[]) => {
      for (const symbol of list) if (found.size < limit && !found.has(symbol.id)) found.set(symbol.id, symbol)
    }

    take(
      rows<Symbol>(
        db.prepare(
          `SELECT ${NODE_COLUMNS} FROM nodes n JOIN files f ON f.id = n.file_id WHERE (n.name = ? OR n.qualified = ?)${kindClause} ORDER BY n.kind = 'file', f.is_test, length(f.path) LIMIT ?`,
        ),
        text,
        text,
        ...kindParams,
        limit,
      ),
    )

    const fts = ftsQuery(text)

    if (fts && found.size < limit)
      take(
        rows<Symbol>(
          db.prepare(
            `SELECT ${NODE_COLUMNS} FROM symbols_fts s JOIN nodes n ON n.id = s.node_id JOIN files f ON f.id = n.file_id WHERE symbols_fts MATCH ?${kindClause} ORDER BY rank LIMIT ?`,
          ),
          fts,
          ...kindParams,
          limit,
        ),
      )

    if (found.size < limit)
      take(
        rows<Symbol>(
          db.prepare(
            `SELECT ${NODE_COLUMNS} FROM nodes n JOIN files f ON f.id = n.file_id WHERE n.qualified LIKE ? ESCAPE '\\'${kindClause} ORDER BY length(n.qualified) LIMIT ?`,
          ),
          `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`,
          ...kindParams,
          limit,
        ),
      )

    return [...found.values()]
  }

  /**
   * One symbol from what an agent or a person writes: `path#Qualified`, `path:line`, a file path, or a name. A name
   * that several symbols share returns them all, so the caller can ask which.
   */
  function lookup(target: string): Symbol[] {
    const text = target.trim().replaceAll("\\", "/")
    const hash = text.indexOf("#")

    if (hash > 0)
      return rows<Symbol>(
        db.prepare(`SELECT ${NODE_COLUMNS} FROM nodes n JOIN files f ON f.id = n.file_id WHERE f.path = ? AND n.qualified = ?`),
        text.slice(0, hash),
        text.slice(hash + 1),
      )

    const atLine = /^(.*):(\d+)$/.exec(text)

    if (atLine) {
      const symbol = row<Symbol>(
        db.prepare(
          `SELECT ${NODE_COLUMNS} FROM nodes n JOIN files f ON f.id = n.file_id WHERE f.path = ? AND n.kind != 'file' AND n.start_line <= ? AND n.end_line >= ? ORDER BY n.end_line - n.start_line LIMIT 1`,
        ),
        atLine[1],
        Number(atLine[2]),
        Number(atLine[2]),
      )

      if (symbol) return [symbol]
    }

    const file = row<Symbol>(
      db.prepare(`SELECT ${NODE_COLUMNS} FROM nodes n JOIN files f ON f.id = n.file_id WHERE n.kind = 'file' AND f.path = ?`),
      text,
    )

    if (file) return [file]

    return rows<Symbol>(
      db.prepare(
        `SELECT ${NODE_COLUMNS} FROM nodes n JOIN files f ON f.id = n.file_id WHERE (n.qualified = ? OR n.name = ?) AND n.kind != 'file' ORDER BY f.is_test, length(f.path) LIMIT 12`,
      ),
      text,
      text,
    )
  }

  /** Walks edges of `kinds` from `start`, `depth` hops, forward (callees) or backward (callers). */
  function walk(start: readonly number[], kinds: readonly EdgeKind[], direction: "out" | "in", depth: number) {
    const seen = new Map<number, { depth: number; via: number; kind: EdgeKind; line: number; confidence: Confidence }>()
    let frontier = [...start]
    const sql =
      direction === "out"
        ? `SELECT src AS from_id, dst AS to_id, kind, line, confidence FROM edges WHERE src IN (%) AND kind IN (${placeholders(kinds.length)})`
        : `SELECT dst AS from_id, src AS to_id, kind, line, confidence FROM edges WHERE dst IN (%) AND kind IN (${placeholders(kinds.length)})`

    for (let level = 1; level <= depth && frontier.length > 0; level++) {
      const next: number[] = []

      for (let at = 0; at < frontier.length; at += 400) {
        const chunk = frontier.slice(at, at + 400)
        const found = rows<{ from_id: number; to_id: number; kind: EdgeKind; line: number; confidence: Confidence }>(
          db.prepare(sql.replace("%", placeholders(chunk.length))),
          ...chunk,
          ...kinds,
        )

        for (const edge of found) {
          if (seen.has(edge.to_id) || start.includes(edge.to_id)) continue
          seen.set(edge.to_id, { depth: level, via: edge.from_id, kind: edge.kind, line: edge.line, confidence: edge.confidence })
          next.push(edge.to_id)
        }
      }

      frontier = next
    }

    const symbols = new Map(nodesByIds([...seen.keys()]).map((symbol) => [symbol.id, symbol]))

    return [...seen.entries()].flatMap(([id, info]) => {
      const symbol = symbols.get(id)

      return symbol ? [{ ...info, symbol }] : []
    })
  }

  /** The symbols that call `ids`, up to `depth` hops. */
  const callers = (ids: readonly number[], depth = 1) => walk(ids, CALL_LIKE, "in", depth)

  /** The symbols `ids` call, up to `depth` hops. */
  const callees = (ids: readonly number[], depth = 1) => walk(ids, CALL_LIKE, "out", depth)

  /**
   * What may break if `ids` change: every symbol and file that reaches them through calls, imports, inheritance or
   * types, with the tests among them. A file's impact includes that of the symbols it contains.
   */
  function impact(ids: readonly number[], depth = 3) {
    const start = new Set(ids)

    for (const id of ids)
      if (nodeById(id)?.kind === "file")
        for (const child of rows<{ id: number }>(
          db.prepare("SELECT n.id FROM nodes n JOIN files f ON f.id = n.file_id WHERE f.node_id = ? AND n.kind != 'file'"),
          id,
        ))
          start.add(child.id)

    const reached = walk([...start], DEPENDENCY, "in", depth).filter((entry) => !start.has(entry.symbol.id))
    const testFiles = new Set(
      rows<{ path: string }>(db.prepare("SELECT path FROM files WHERE is_test = 1")).map((file) => file.path),
    )

    const files = [...new Set(reached.map((entry) => entry.symbol.path))]

    return {
      symbols: reached,
      files: files.filter((path) => !testFiles.has(path)),
      tests: files.filter((path) => testFiles.has(path)),
    }
  }

  /** A file's symbols with line ranges, nested by containment. */
  function outline(path: string) {
    return rows<Symbol & { parent_id: number | null; depth?: number }>(
      db.prepare(
        `SELECT ${NODE_COLUMNS} FROM nodes n JOIN files f ON f.id = n.file_id WHERE f.path = ? AND n.kind != 'file' ORDER BY n.start_line, n.end_line DESC`,
      ),
      path.replaceAll("\\", "/"),
    )
  }

  /** Every file ranked for a project overview, with `focus` files biasing the rank toward their neighbourhood. */
  function rankFiles(focus: readonly string[] = []) {
    const files = rows<{ node_id: number; path: string; is_test: number }>(
      db.prepare("SELECT node_id, path, is_test FROM files WHERE grammar IS NOT NULL"),
    )
    const nodeFile = new Map(
      rows<{ id: number; node_id: number }>(
        db.prepare("SELECT n.id, f.node_id FROM nodes n JOIN files f ON f.id = n.file_id"),
      ).map((entry) => [entry.id, entry.node_id]),
    )
    const weights = new Map<string, { src: number; dst: number; weight: number }>()

    for (const edge of rows<Pick<EdgeRow, "src" | "dst" | "kind">>(
      db.prepare("SELECT src, dst, kind FROM edges WHERE kind IN ('calls', 'imports', 'inherits', 'implements', 'uses_type')"),
    )) {
      const src = nodeFile.get(edge.src)
      const dst = nodeFile.get(edge.dst)

      if (src === undefined || dst === undefined || src === dst) continue
      const key = `${src}:${dst}`
      const existing = weights.get(key)

      if (existing) existing.weight += 1
      else weights.set(key, { src, dst, weight: 1 })
    }

    const focusSet = new Set(files.filter((file) => focus.includes(file.path)).map((file) => file.node_id))
    const ranks = pageRank({ nodes: files.map((file) => file.node_id), edges: [...weights.values()], focus: focusSet })

    return files
      .map((file) => ({ path: file.path, node: file.node_id, test: file.is_test === 1, rank: ranks.get(file.node_id) ?? 0 }))
      .toSorted((a, b) => b.rank - a.rank || a.path.localeCompare(b.path))
  }

  /**
   * A ranked overview of the project that fits `budget` tokens: the most depended-on files with their top-level
   * symbols' signatures, as the agent gets at session start.
   */
  function map(input: { budget?: number; focus?: readonly string[] } = {}) {
    const budgetChars = (input.budget ?? 1500) * 4
    const lines: string[] = []
    let used = 0

    for (const file of rankFiles(input.focus).filter((entry) => !entry.test)) {
      const symbols = rows<{ kind: NodeKind; signature: string; start_line: number }>(
        db.prepare(
          "SELECT n.kind, n.signature, n.start_line FROM nodes n JOIN files f ON f.id = n.file_id WHERE f.node_id = ? AND n.kind != 'file' AND (n.parent_id IS NULL OR n.kind = 'method') ORDER BY (SELECT count(*) FROM edges e WHERE e.dst = n.id) DESC, n.start_line LIMIT 8",
        ),
        file.node,
      ).toSorted((a, b) => a.start_line - b.start_line)
      const block = [`${file.path}`, ...symbols.map((symbol) => `  ${symbol.start_line}: ${symbol.signature}`)]
      const size = block.reduce((total, line) => total + line.length + 1, 0)

      if (used + size > budgetChars) {
        if (used + file.path.length + 1 > budgetChars) break
        lines.push(file.path)
        used += file.path.length + 1
        continue
      }

      lines.push(...block)
      used += size
    }

    return lines.join("\n")
  }

  function stats() {
    const count = (sql: string) => row<{ n: number }>(db.prepare(sql))?.n ?? 0
    const languages = rows<{ grammar: string; files: number }>(
      db.prepare("SELECT grammar, count(*) AS files FROM files WHERE grammar IS NOT NULL GROUP BY grammar ORDER BY files DESC"),
    )

    return {
      files: count("SELECT count(*) AS n FROM files"),
      symbols: count("SELECT count(*) AS n FROM nodes WHERE kind != 'file'"),
      links: count("SELECT count(*) AS n FROM edges WHERE kind != 'contains'"),
      notes: count("SELECT count(*) AS n FROM notes"),
      staleNotes: count("SELECT count(*) AS n FROM notes WHERE stale = 1"),
      parseErrors: count("SELECT count(*) AS n FROM files WHERE error IS NOT NULL"),
      skipped: count("SELECT count(*) AS n FROM skipped"),
      indexedAt: Number(row<{ value: string }>(db.prepare("SELECT value FROM meta WHERE key = 'resolved_at'"))?.value ?? 0),
      languages,
      kinds: rows<{ kind: NodeKind; count: number }>(db.prepare("SELECT kind, count(*) AS count FROM nodes GROUP BY kind")),
      edgeKinds: rows<{ kind: EdgeKind; count: number }>(db.prepare("SELECT kind, count(*) AS count FROM edges GROUP BY kind")),
    }
  }

  const skipped = (limit = 200) =>
    rows<{ path: string; reason: string }>(db.prepare("SELECT path, reason FROM skipped ORDER BY path LIMIT ?"), limit)

  const errors = (limit = 200) =>
    rows<{ path: string; error: string }>(db.prepare("SELECT path, error FROM files WHERE error IS NOT NULL ORDER BY path LIMIT ?"), limit)

  /** Nodes and edges around `ids`, `depth` hops in both directions, capped at `limit` nodes, for the graph viewer. */
  function neighbourhood(ids: readonly number[], depth: number, limit = 400) {
    const included = new Set(ids)
    let frontier = [...ids]

    for (let level = 0; level < depth && frontier.length > 0 && included.size < limit; level++) {
      const next: number[] = []
      const found = rows<{ src: number; dst: number }>(
        db.prepare(
          `SELECT src, dst FROM edges WHERE src IN (${placeholders(frontier.length)}) OR dst IN (${placeholders(frontier.length)}) LIMIT ?`,
        ),
        ...frontier,
        ...frontier,
        limit * 4,
      )

      for (const edge of found)
        for (const id of [edge.src, edge.dst])
          if (!included.has(id) && included.size < limit) {
            included.add(id)
            next.push(id)
          }

      frontier = next
    }

    const list = [...included]
    const edges =
      list.length === 0
        ? []
        : rows<EdgeRow>(
            db.prepare(
              `SELECT src, dst, kind, confidence, line FROM edges WHERE src IN (${placeholders(list.length)}) AND dst IN (${placeholders(list.length)})`,
            ),
            ...list,
            ...list,
          )

    return { nodes: nodesByIds(list), edges }
  }

  /** Folders with their file and symbol counts and the links between them, for the zoomed-out view. */
  function folders(depth = 2) {
    const folderOf = (path: string) => {
      const parts = path.split("/")

      return parts.length <= 1 ? "." : parts.slice(0, Math.min(depth, parts.length - 1)).join("/")
    }

    const files = rows<{ node_id: number; path: string; symbols: number }>(
      db.prepare("SELECT f.node_id, f.path, (SELECT count(*) FROM nodes n WHERE n.file_id = f.id) - 1 AS symbols FROM files f"),
    )
    const nodeFolder = new Map<number, string>()
    const groups = new Map<string, { id: string; files: number; symbols: number }>()

    for (const file of files) {
      const folder = folderOf(file.path)
      nodeFolder.set(file.node_id, folder)
      const group = groups.get(folder) ?? { id: folder, files: 0, symbols: 0 }
      group.files += 1
      group.symbols += file.symbols
      groups.set(folder, group)
    }

    const nodeToFile = new Map(
      rows<{ id: number; node_id: number }>(db.prepare("SELECT n.id, f.node_id FROM nodes n JOIN files f ON f.id = n.file_id")).map(
        (entry) => [entry.id, entry.node_id],
      ),
    )
    const links = new Map<string, { src: string; dst: string; weight: number }>()

    for (const edge of rows<{ src: number; dst: number }>(db.prepare("SELECT src, dst FROM edges WHERE kind != 'contains'"))) {
      const src = nodeFolder.get(nodeToFile.get(edge.src) ?? -1)
      const dst = nodeFolder.get(nodeToFile.get(edge.dst) ?? -1)

      if (!src || !dst || src === dst) continue
      const key = `${src}→${dst}`
      const link = links.get(key) ?? { src, dst, weight: 0 }
      link.weight += 1
      links.set(key, link)
    }

    return { folders: [...groups.values()], links: [...links.values()] }
  }

  // Notes ---------------------------------------------------------------------------------------------------------

  function addNote(input: { target: string; text: string; author: "agent" | "user"; session?: string; now?: number }) {
    const now = input.now ?? Date.now()
    const target = input.target.trim().replaceAll("\\", "/")
    const anchor = target ? (store.anchorOf(target) ?? null) : null
    db.prepare(
      "INSERT INTO notes (target, text, author, session, created, updated, stale, anchor) VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
    ).run(target, input.text, input.author, input.session ?? null, now, now, anchor)
    const id = row<{ id: number }>(db.prepare("SELECT last_insert_rowid() AS id"))?.id ?? 0
    db.prepare("INSERT INTO notes_fts (text, note_id) VALUES (?, ?)").run(`${target} ${input.text}`, id)

    return id
  }

  function updateNote(id: number, text: string, now = Date.now()) {
    const note = row<NoteRow>(db.prepare("SELECT * FROM notes WHERE id = ?"), id)

    if (!note) return false
    const anchor = note.target ? (store.anchorOf(note.target) ?? null) : null
    db.prepare("UPDATE notes SET text = ?, updated = ?, stale = 0, anchor = ? WHERE id = ?").run(text, now, anchor, id)
    db.prepare("DELETE FROM notes_fts WHERE note_id = ?").run(id)
    db.prepare("INSERT INTO notes_fts (text, note_id) VALUES (?, ?)").run(`${note.target} ${text}`, id)

    return true
  }

  function deleteNote(id: number) {
    db.prepare("DELETE FROM notes WHERE id = ?").run(id)
    db.prepare("DELETE FROM notes_fts WHERE note_id = ?").run(id)
  }

  function searchNotes(input: { query?: string; target?: string; staleOnly?: boolean; limit?: number } = {}) {
    const limit = input.limit ?? 50
    const where: string[] = []
    const params: SqlValue[] = []

    if (input.query?.trim()) {
      const fts = ftsQuery(input.query)

      if (fts) {
        where.push("id IN (SELECT note_id FROM notes_fts WHERE notes_fts MATCH ?)")
        params.push(fts)
      }
    }

    if (input.target !== undefined) {
      where.push("(target = ? OR target LIKE ? ESCAPE '\\')")
      const target = input.target.replaceAll("\\", "/")
      params.push(target, `${target.replace(/[\\%_]/g, (char) => `\\${char}`)}#%`)
    }

    if (input.staleOnly) where.push("stale = 1")

    return rows<NoteRow>(
      db.prepare(`SELECT * FROM notes ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY updated DESC LIMIT ?`),
      ...params,
      limit,
    )
  }

  /** Notes attached to a symbol, its file, or the files of the given paths: appended to read and edit results. */
  const notesFor = (targets: readonly string[]) =>
    targets.length === 0
      ? []
      : rows<NoteRow>(
          db.prepare(`SELECT * FROM notes WHERE target IN (${placeholders(targets.length)}) ORDER BY updated DESC LIMIT 20`),
          ...targets,
        )

  return {
    nodeById,
    nodesByIds,
    find,
    lookup,
    callers,
    callees,
    impact,
    outline,
    rankFiles,
    map,
    stats,
    skipped,
    errors,
    neighbourhood,
    folders,
    addNote,
    updateNote,
    deleteNote,
    searchNotes,
    notesFor,
  }
}

export type Queries = ReturnType<typeof createQueries>
