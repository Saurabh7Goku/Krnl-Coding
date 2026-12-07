import type { Queries, Symbol } from "./query.js"
import type { NoteRow } from "./store.js"

/**
 * Compact, line-per-item text for the agent: every line carries `path:line` so the agent can read exactly that code
 * next, and nothing carries a function body.
 */
export const symbolLine = (symbol: Pick<Symbol, "kind" | "qualified" | "path" | "start_line" | "end_line" | "signature">) =>
  symbol.kind === "file"
    ? `file ${symbol.path}`
    : `${symbol.kind} ${symbol.qualified}  ${symbol.path}:${symbol.start_line}-${symbol.end_line}${symbol.signature ? `  ${symbol.signature}` : ""}`

export function formatSymbols(list: readonly Symbol[], empty: string) {
  return list.length === 0 ? empty : list.map(symbolLine).join("\n")
}

type Walked = ReturnType<Queries["callers"]>[number]

export function formatWalk(start: readonly Symbol[], walked: readonly Walked[], direction: "callers" | "callees") {
  if (walked.length === 0)
    return `No ${direction} found for ${start.map((symbol) => symbol.qualified).join(", ")} (dynamic calls are not seen).`

  const byDepth = Map.groupBy(walked, (entry) => entry.depth)
  const guessed = walked.some((entry) => entry.confidence !== "exact")

  return [
    ...[...byDepth.entries()]
      .toSorted(([a], [b]) => a - b)
      .flatMap(([depth, entries]) => [
        `${depth === 1 ? "direct" : `${depth} hops`} (${entries.length}):`,
        ...entries.map(
          (entry) =>
            `  ${symbolLine(entry.symbol)}${entry.line ? `  [call at line ${entry.line}]` : ""}${entry.confidence === "exact" ? "" : "  (by name)"}`,
        ),
      ]),
    ...(guessed ? ["(by name) = matched by name only; no language server confirmed it."] : []),
  ].join("\n")
}

export function formatImpact(start: readonly Symbol[], impact: ReturnType<Queries["impact"]>, limit = 60) {
  const lines = [
    `Impact of changing ${start.map((symbol) => symbol.qualified).join(", ")}: ${impact.symbols.length} dependent symbols in ${impact.files.length} files, ${impact.tests.length} test files.`,
  ]

  if (impact.tests.length > 0) lines.push("tests:", ...impact.tests.map((path) => `  ${path}`))

  if (impact.files.length > 0) lines.push("files:", ...impact.files.slice(0, limit).map((path) => `  ${path}`))

  const direct = impact.symbols.filter((entry) => entry.depth === 1 && entry.symbol.kind !== "file")

  if (direct.length > 0)
    lines.push("direct dependants:", ...direct.slice(0, limit).map((entry) => `  ${symbolLine(entry.symbol)}`))

  if (impact.files.length > limit) lines.push(`… ${impact.files.length - limit} more files`)

  return lines.join("\n")
}

export function formatOutline(path: string, symbols: ReturnType<Queries["outline"]>) {
  if (symbols.length === 0) return `No symbols indexed in ${path}. It may be unsupported, skipped or not yet indexed.`

  const depth = new Map<number, number>()

  return [
    path,
    ...symbols.map((symbol) => {
      const level = symbol.parent_id === null ? 0 : (depth.get(symbol.parent_id) ?? 0) + 1
      depth.set(symbol.id, level)

      return `${"  ".repeat(level + 1)}${symbol.start_line}-${symbol.end_line} ${symbol.kind} ${symbol.name}${symbol.signature ? `  ${symbol.signature}` : ""}`
    }),
  ].join("\n")
}

const date = (time: number) => new Date(time).toISOString().slice(0, 10)

export function formatNotes(notes: readonly NoteRow[], empty = "No notes.") {
  if (notes.length === 0) return empty

  return notes
    .map(
      (note) =>
        `#${note.id} [${note.target || "project"}] ${note.author} ${date(note.updated)}${note.stale ? " (possibly stale: code changed since)" : ""}\n  ${note.text.replaceAll("\n", "\n  ")}`,
    )
    .join("\n")
}

/** Several symbols match a name: the agent picks one by `path#Qualified`. */
export const formatAmbiguous = (target: string, list: readonly Symbol[]) =>
  `"${target}" matches ${list.length} symbols. Repeat with one of these targets:\n${list
    .map((symbol) => `  ${symbol.path}#${symbol.qualified}  (${symbol.kind}, line ${symbol.start_line})`)
    .join("\n")}`
