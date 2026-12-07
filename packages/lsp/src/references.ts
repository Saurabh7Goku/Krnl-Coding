import path from "node:path"
import type { LspManager } from "./manager.js"

/** Longest a graph check waits for a language server to start and answer before keeping name-based links. */
const BUDGET_MS = 12_000

/**
 * Where a symbol is used, by the project's language server, as project-relative paths with 0-based lines: the shape
 * the code graph's verifier takes. `undefined` when no installed server handles the file, or it did not answer in time.
 */
export function referenceFinder(lsp: LspManager, root: string) {
  return async (file: string, position: { line: number; character: number }) => {
    if (!lsp.handles(file)) return undefined
    const timeout = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), BUDGET_MS).unref())
    const answer = (async () => {
      const client = await lsp.clientFor(file)

      if (!client) return undefined
      const found = await lsp.references(file, position)

      return found.flatMap((location) => {
        const relative = path.relative(root, location.path)

        if (relative.startsWith("..") || path.isAbsolute(relative)) return []

        return [{ path: relative.split(path.sep).join("/"), line: location.line }]
      })
    })().catch(() => undefined)

    return Promise.race([answer, timeout])
  }
}
