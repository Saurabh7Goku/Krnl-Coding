export * as CheckAffected from "./affected.js"

import type { createQueries } from "@krnl/codegraph/query"
import { graphFor, type ProjectRef } from "@krnl/codegraph/registry"
import { Global } from "@krnl/util/global"
import path from "path"

type Queries = Pick<ReturnType<typeof createQueries>, "lookup" | "impact">

const LIMIT = 50

/** The test files the code graph links to `files` (project-relative), de-duplicated, forward slashes, at most 50. */
export function tests(queries: Queries, files: readonly string[]): readonly string[] {
  const found = new Set<string>()

  for (const file of files) {
    const ids = queries.lookup(file.replaceAll("\\", "/")).map((symbol) => symbol.id)

    if (ids.length === 0) continue

    for (const test of queries.impact(ids, 3).tests) found.add(test.replaceAll("\\", "/"))
  }

  return [...found].slice(0, LIMIT)
}

/** As `tests`, from the project's own graph; none while it is still indexing or if it cannot be opened. */
export function forProject(project: ProjectRef, files: readonly string[]): readonly string[] {
  try {
    const entry = graphFor(project, { dataDir: Global.Path.data })

    if (entry.indexer.state().status !== "ready") return []
    const relative = files.map((file) => (path.isAbsolute(file) ? path.relative(project.directory, file) : file))

    return tests(entry.queries, relative)
  } catch {
    return []
  }
}
