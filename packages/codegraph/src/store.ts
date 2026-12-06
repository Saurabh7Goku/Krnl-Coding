import { createHash } from "node:crypto"
import { row, rows, transaction, type Database } from "./db.js"
import type { Extraction } from "./extract.js"
import { FAMILY, type Grammar, type NodeKind, type RefKind } from "./languages.js"
import { createImportResolver } from "./resolve-imports.js"

/** Bumped when the schema or what the extractor produces changes; an older database is rebuilt. */
export const SCHEMA_VERSION = 2

export type EdgeKind = "contains" | "imports" | "calls" | "inherits" | "implements" | "uses_type" | "tests"

export type Confidence = "exact" | "candidate"

export type FileRow = {
  id: number
  path: string
  hash: string
  grammar: Grammar | null
  lines: number
  is_test: number
  indexed_at: number
  error: string | null
  node_id: number
}

export type NodeRow = {
  id: number
  file_id: number
  kind: NodeKind
  name: string
  qualified: string
  start_line: number
  end_line: number
  signature: string
  parent_id: number | null
  body_hash: string
  path: string
}

export type EdgeRow = { src: number; dst: number; kind: EdgeKind; confidence: Confidence; line: number }

export type NoteRow = {
  id: number
  target: string
  text: string
  author: "agent" | "user"
  session: string | null
  created: number
  updated: number
  stale: number
  anchor: string | null
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, grammar TEXT, lines INTEGER NOT NULL DEFAULT 0,
  is_test INTEGER NOT NULL DEFAULT 0, indexed_at INTEGER NOT NULL, error TEXT, node_id INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS nodes (
  id INTEGER PRIMARY KEY, file_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, qualified TEXT NOT NULL,
  start_line INTEGER NOT NULL, end_line INTEGER NOT NULL, signature TEXT NOT NULL DEFAULT '', parent_id INTEGER,
  body_hash TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS nodes_file ON nodes (file_id);
CREATE INDEX IF NOT EXISTS nodes_name ON nodes (name);
CREATE TABLE IF NOT EXISTS refs (file_id INTEGER NOT NULL, from_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, line INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS refs_file ON refs (file_id);
CREATE TABLE IF NOT EXISTS imports (file_id INTEGER NOT NULL, spec TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS imports_file ON imports (file_id);
CREATE TABLE IF NOT EXISTS edges (src INTEGER NOT NULL, dst INTEGER NOT NULL, kind TEXT NOT NULL, confidence TEXT NOT NULL, line INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS edges_src ON edges (src, kind);
CREATE INDEX IF NOT EXISTS edges_dst ON edges (dst, kind);
CREATE TABLE IF NOT EXISTS skipped (path TEXT PRIMARY KEY, reason TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY, target TEXT NOT NULL, text TEXT NOT NULL, author TEXT NOT NULL, session TEXT,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, stale INTEGER NOT NULL DEFAULT 0, anchor TEXT
);
CREATE INDEX IF NOT EXISTS notes_target ON notes (target);
CREATE VIRTUAL TABLE IF NOT EXISTS symbols_fts USING fts5(name, qualified, path, node_id UNINDEXED, tokenize = "unicode61 tokenchars '_'");
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(text, note_id UNINDEXED);
`

const DROP = `
DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS nodes; DROP TABLE IF EXISTS refs; DROP TABLE IF EXISTS imports;
DROP TABLE IF EXISTS edges; DROP TABLE IF EXISTS skipped; DROP TABLE IF EXISTS symbols_fts;
`

export const hashText = (text: string) => createHash("sha1").update(text).digest("hex")

const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1)

/** What a reference may resolve to. */
const TARGETS = {
  call: ["function", "method", "class"],
  member: ["method", "function"],
  inherits: ["class", "interface"],
  implements: ["interface", "class"],
  type: ["class", "interface", "type"],
} as const satisfies { [K in RefKind]: readonly NodeKind[] }

const EDGE_OF_REF = {
  call: "calls",
  member: "calls",
  inherits: "inherits",
  implements: "implements",
  type: "uses_type",
} as const satisfies { [K in RefKind]: EdgeKind }

/** A name defined in more places than this, none of them in this file or a file it imports, is too common to link. */
const AMBIGUOUS = 3

/**
 * The definitions a name resolves to: this file's, else an imported file's, else any when the name is rare. A call on
 * an object (`a.save()`) never takes the last step: method names repeat too often to guess from the name alone.
 */
function pick<T>(kind: RefKind, local: T[], viaImport: T[], all: T[]): T[] {
  if (local.length > 0) return local

  if (viaImport.length > 0) return viaImport

  return kind !== "member" && all.length <= AMBIGUOUS ? all : []
}

export function openStore(db: Database) {
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = OFF;")
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
  const version = row<{ value: string }>(db.prepare("SELECT value FROM meta WHERE key = 'schema'"))?.value

  // Notes survive a rebuild: they are the user's and the agent's, not derived from the code.
  if (version !== String(SCHEMA_VERSION)) db.exec(DROP)
  db.exec(SCHEMA)
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', ?)").run(String(SCHEMA_VERSION))

  const statements = {
    fileByPath: db.prepare("SELECT * FROM files WHERE path = ?"),
    insertFile: db.prepare(
      "INSERT INTO files (path, hash, grammar, lines, is_test, indexed_at, error) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ),
    updateFile: db.prepare(
      "UPDATE files SET hash = ?, grammar = ?, lines = ?, is_test = ?, indexed_at = ?, error = ? WHERE id = ?",
    ),
    setFileNode: db.prepare("UPDATE files SET node_id = ? WHERE id = ?"),
    insertNode: db.prepare(
      "INSERT INTO nodes (file_id, kind, name, qualified, start_line, end_line, signature, parent_id, body_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ),
    insertRef: db.prepare("INSERT INTO refs (file_id, from_id, kind, name, line) VALUES (?, ?, ?, ?, ?)"),
    insertImport: db.prepare("INSERT INTO imports (file_id, spec) VALUES (?, ?)"),
    insertFts: db.prepare("INSERT INTO symbols_fts (name, qualified, path, node_id) VALUES (?, ?, ?, ?)"),
    deleteFts: db.prepare("DELETE FROM symbols_fts WHERE node_id IN (SELECT id FROM nodes WHERE file_id = ?)"),
    deleteNodes: db.prepare("DELETE FROM nodes WHERE file_id = ?"),
    deleteRefs: db.prepare("DELETE FROM refs WHERE file_id = ?"),
    deleteImports: db.prepare("DELETE FROM imports WHERE file_id = ?"),
    deleteFile: db.prepare("DELETE FROM files WHERE id = ?"),
    insertEdge: db.prepare("INSERT INTO edges (src, dst, kind, confidence, line) VALUES (?, ?, ?, ?, ?)"),
    skip: db.prepare("INSERT OR REPLACE INTO skipped (path, reason) VALUES (?, ?)"),
    unskip: db.prepare("DELETE FROM skipped WHERE path = ?"),
  }

  const clearFile = (fileId: number) => {
    statements.deleteFts.run(fileId)
    statements.deleteNodes.run(fileId)
    statements.deleteRefs.run(fileId)
    statements.deleteImports.run(fileId)
  }

  /** The stored hash of every indexed file, to find what changed. */
  const hashes = () =>
    new Map(rows<{ path: string; hash: string }>(db.prepare("SELECT path, hash FROM files")).map((r) => [r.path, r.hash]))

  /** Replaces one file's nodes, references and imports. Edges are rebuilt by `resolve`. */
  function writeFile(input: {
    path: string
    source: string
    grammar: Grammar | undefined
    isTest: boolean
    extraction?: Extraction
    error?: string
    now?: number
  }) {
    const now = input.now ?? Date.now()
    const hash = hashText(input.source)
    const lines = input.source.split("\n")

    transaction(db, () => {
      statements.unskip.run(input.path)
      const existing = row<FileRow>(statements.fileByPath, input.path)
      let fileId: number

      if (existing) {
        fileId = existing.id
        clearFile(fileId)
        statements.updateFile.run(
          hash,
          input.grammar ?? null,
          lines.length,
          Number(input.isTest),
          now,
          input.error ?? null,
          fileId,
        )
      } else {
        statements.insertFile.run(
          input.path,
          hash,
          input.grammar ?? null,
          lines.length,
          Number(input.isTest),
          now,
          input.error ?? null,
        )
        fileId = row<{ id: number }>(db.prepare("SELECT last_insert_rowid() AS id"))?.id ?? 0
      }

      const fileNode = insertNode(fileId, "file", basename(input.path), input.path, 1, lines.length, "", null, hash)
      statements.setFileNode.run(fileNode, fileId)
      statements.insertFts.run(basename(input.path), input.path, input.path, fileNode)

      const extraction = input.extraction

      if (!extraction) return

      const ids: number[] = []

      for (const def of extraction.defs) {
        const body = lines.slice(def.start - 1, def.end).join("\n")
        const id = insertNode(
          fileId,
          def.kind,
          def.name,
          def.qualified,
          def.start,
          def.end,
          def.signature,
          def.parent === undefined ? null : ids[def.parent],
          hashText(body),
        )
        ids.push(id)
        statements.insertFts.run(def.name, def.qualified, input.path, id)
      }

      for (const ref of extraction.refs)
        statements.insertRef.run(fileId, ref.from === undefined ? fileNode : ids[ref.from], ref.kind, ref.name, ref.line)

      for (const spec of extraction.imports) statements.insertImport.run(fileId, spec)
    })
  }

  function insertNode(
    fileId: number,
    kind: NodeKind,
    name: string,
    qualified: string,
    start: number,
    end: number,
    signature: string,
    parent: number | null,
    bodyHash: string,
  ) {
    statements.insertNode.run(fileId, kind, name, qualified, start, end, signature, parent, bodyHash)

    return row<{ id: number }>(db.prepare("SELECT last_insert_rowid() AS id"))?.id ?? 0
  }

  function removeFile(path: string) {
    const existing = row<FileRow>(statements.fileByPath, path)

    if (!existing) return
    transaction(db, () => {
      clearFile(existing.id)
      statements.deleteFile.run(existing.id)
    })
  }

  function skip(path: string, reason: string) {
    removeFile(path)
    statements.skip.run(path, reason)
  }

  /**
   * Rebuilds every edge from the stored references and imports, resolving names to definitions: in the same file
   * first, then in files it imports, then anywhere when the name is rare enough to be a fair guess. All such links are
   * `candidate`; a language server upgrades them to `exact` on query.
   */
  function resolve() {
    const files = rows<{ id: number; path: string; is_test: number; node_id: number; grammar: Grammar | null }>(
      db.prepare("SELECT id, path, is_test, node_id, grammar FROM files"),
    )
    const nodes = rows<{ id: number; file_id: number; kind: NodeKind; name: string; parent_id: number | null }>(
      db.prepare("SELECT id, file_id, kind, name, parent_id FROM nodes WHERE kind != 'file'"),
    )
    const fileById = new Map(files.map((file) => [file.id, file]))

    const familyOf = (fileId: number) => {
      const grammar = fileById.get(fileId)?.grammar

      return grammar ? FAMILY[grammar] : undefined
    }
    const nodeFile = new Map(nodes.map((node) => [node.id, node.file_id]))
    const byName = Map.groupBy(nodes, (node) => node.name)

    const importer = createImportResolver(files.map((file) => file.path))
    const pathToFile = new Map(files.map((file) => [file.path, file]))
    const importsOf = new Map<number, Set<number>>()

    for (const entry of rows<{ file_id: number; spec: string }>(db.prepare("SELECT file_id, spec FROM imports"))) {
      const from = fileById.get(entry.file_id)

      if (!from) continue
      const set = importsOf.get(entry.file_id) ?? new Set<number>()

      for (const target of importer(from.path, entry.spec, from.grammar ?? undefined)) {
        const file = pathToFile.get(target)

        if (file && file.id !== from.id) set.add(file.id)
      }

      importsOf.set(entry.file_id, set)
    }

    const edges: EdgeRow[] = []
    const seen = new Set<string>()

    const add = (src: number, dst: number, kind: EdgeKind, line = 0) => {
      const key = `${src}:${dst}:${kind}`

      if (src === dst || seen.has(key)) return
      seen.add(key)
      edges.push({ src, dst, kind, confidence: "candidate", line })
    }

    for (const node of nodes) {
      const file = fileById.get(node.file_id)

      if (file) add(node.parent_id ?? file.node_id, node.id, "contains")
    }

    for (const [fileId, targets] of importsOf) {
      const from = fileById.get(fileId)

      for (const target of targets) {
        const to = fileById.get(target)

        if (from && to) add(from.node_id, to.node_id, "imports")
      }
    }

    const refs = rows<{ file_id: number; from_id: number; kind: RefKind; name: string; line: number }>(
      db.prepare("SELECT file_id, from_id, kind, name, line FROM refs"),
    )

    for (const ref of refs) {
      const allowed: readonly NodeKind[] = TARGETS[ref.kind]
      const family = familyOf(ref.file_id)
      const candidates = (byName.get(ref.name) ?? []).filter(
        (node) => allowed.includes(node.kind) && familyOf(node.file_id) === family,
      )

      if (candidates.length === 0) continue
      const local = candidates.filter((node) => node.file_id === ref.file_id)
      const imported = importsOf.get(ref.file_id)
      const viaImport = imported ? candidates.filter((node) => imported.has(node.file_id)) : []

      for (const target of pick(ref.kind, local, viaImport, candidates)) {
        add(ref.from_id, target.id, EDGE_OF_REF[ref.kind], ref.line)

        const source = fileById.get(ref.file_id)
        const targetFile = fileById.get(nodeFile.get(target.id) ?? -1)

        if ((ref.kind === "call" || ref.kind === "member") && source?.is_test && targetFile && !targetFile.is_test)
          add(source.node_id, target.id, "tests", ref.line)
      }
    }

    transaction(db, () => {
      db.exec("DELETE FROM edges")

      for (const edge of edges) statements.insertEdge.run(edge.src, edge.dst, edge.kind, edge.confidence, edge.line)
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('resolved_at', ?)").run(String(Date.now()))
    })
    refreshNotes()

    return edges.length
  }

  /** Marks notes stale when what they are attached to was deleted or its code changed since the note was written. */
  function refreshNotes() {
    const notes = rows<NoteRow>(db.prepare("SELECT * FROM notes WHERE target != ''"))
    const mark = db.prepare("UPDATE notes SET stale = ? WHERE id = ?")

    transaction(db, () => {
      for (const note of notes) {
        const anchor = anchorOf(note.target)
        // A symbol note goes stale when the symbol's code changed; a file note only when the file is gone.
        const changed = note.target.includes("#") && note.anchor !== null && anchor !== note.anchor
        const stale = anchor === undefined || changed

        if (Boolean(note.stale) !== stale) mark.run(Number(stale), note.id)
      }
    })
  }

  /**
   * What a note is anchored to: a symbol's body hash for `path#Qualified`, the file's path for a file note (a file
   * note goes stale only when the file is deleted). Undefined when the target no longer exists.
   */
  function anchorOf(target: string) {
    const hash = target.indexOf("#")

    if (hash < 0) return row<{ path: string }>(statements.fileByPath, target)?.path

    const node = row<{ body_hash: string }>(
      db.prepare(
        "SELECT n.body_hash FROM nodes n JOIN files f ON f.id = n.file_id WHERE f.path = ? AND n.qualified = ? LIMIT 1",
      ),
      target.slice(0, hash),
      target.slice(hash + 1),
    )

    return node?.body_hash
  }

  return { db, hashes, writeFile, removeFile, skip, resolve, refreshNotes, anchorOf }
}

export type Store = ReturnType<typeof openStore>
