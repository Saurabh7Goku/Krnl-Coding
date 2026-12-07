import { loadGrammar } from "#grammars"
import { openDatabase } from "#open-database"
import { mkdirSync, rmSync } from "node:fs"
import path from "node:path"
import { createExtractor } from "./extract.js"
import { createIndexer, type IndexState } from "./indexer.js"
import { createQueries } from "./query.js"
import { openStore } from "./store.js"
import { verifyCallers, type ReferenceFinder, type Verification } from "./verify.js"

export type ProjectRef = { id: string; directory: string }

/** What the agent's graph queries cost and returned this process, for the viewer's "tokens saved" estimate. */
export type GraphUsage = { queries: number; outputChars: number }

export type GraphEntry = {
  project: ProjectRef
  file: string
  queries: ReturnType<typeof createQueries>
  indexer: ReturnType<typeof createIndexer>
  usage: GraphUsage
  /** Lets a language server confirm or correct the callers of each symbol (see verify.ts); at most three per call. */
  confirmCallers: (ids: readonly number[], references: ReferenceFinder) => Promise<Verification[]>
  close: () => void
}

let extractor: ReturnType<typeof createExtractor> | undefined
const entries = new Map<string, GraphEntry>()

/** One file per project, named by its id; ids are made safe for a file name. */
export const graphFile = (dataDir: string, projectID: string) =>
  path.join(dataDir, "graph", `${projectID.replace(/[^A-Za-z0-9._-]/g, "_")}.db`)

/**
 * The code graph of one project, opened on first use: indexing starts in the background and a watcher keeps it fresh.
 * Every project has its own database, so graphs and notes never mix between projects.
 */
export function graphFor(project: ProjectRef, options: { dataDir: string; watch?: boolean }): GraphEntry {
  const existing = entries.get(project.id)

  if (existing) return existing

  const file = graphFile(options.dataDir, project.id)
  mkdirSync(path.dirname(file), { recursive: true })
  const db = openDatabase(file)
  const store = openStore(db)
  extractor ??= createExtractor(loadGrammar)
  const indexer = createIndexer({ root: project.directory, store, extractor })
  const stop = options.watch === false ? () => {} : indexer.watch()

  const entry: GraphEntry = {
    project,
    file,
    queries: createQueries(store),
    indexer,
    usage: { queries: 0, outputChars: 0 },
    confirmCallers: (ids, references) =>
      Promise.all(ids.slice(0, 3).map((symbolId) => verifyCallers({ store, root: project.directory, symbolId, references }))),
    close: () => {
      stop()
      db.close()
      entries.delete(project.id)
    },
  }
  entries.set(project.id, entry)
  void indexer.sync()

  return entry
}

/** The graph if it is already open, without starting one. */
export const openGraph = (projectID: string) => entries.get(projectID)

/** Deletes a project's graph and notes, as when the project is removed from Krnl. */
export function deleteGraph(projectID: string, dataDir: string) {
  entries.get(projectID)?.close()
  const file = graphFile(dataDir, projectID)

  for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true })
}

export function recordUsage(entry: GraphEntry, output: string) {
  entry.usage.queries += 1
  entry.usage.outputChars += output.length
}

/**
 * A rough count of tokens the graph saved: each query stands in for about one grep and the reads that follow it
 * (~1,500 tokens, the figure the eval measures against), less what the query itself returned. An estimate, shown as one.
 */
export const estimatedTokensSaved = (usage: GraphUsage) =>
  Math.max(0, usage.queries * 1500 - Math.round(usage.outputChars / 4))

export type { IndexState }

const startupMaps = new WeakMap<GraphEntry, string>()

/**
 * The ranked project map a session starts with (~`budget` tokens), computed once per graph when it is first ready so
 * every session in the process sees the same text. Undefined while the first index is still running.
 */
export function startupMap(entry: GraphEntry, budget = 1500) {
  const cached = startupMaps.get(entry)

  if (cached !== undefined) return cached

  if (entry.indexer.state().status !== "ready") return undefined
  const text = entry.queries.map({ budget })
  startupMaps.set(entry, text)

  return text
}
