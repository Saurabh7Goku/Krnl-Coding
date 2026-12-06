import { Language, Parser, Query, type Node } from "web-tree-sitter"
import { CONTAINERS, QUERIES, type Grammar, type NodeKind, type RefKind } from "./languages.js"

export type Def = {
  kind: Exclude<NodeKind, "file">
  name: string
  /** Name qualified by the classes, traits or receivers around it: `Store.save`. */
  qualified: string
  /** 1-based, inclusive. */
  start: number
  end: number
  signature: string
  /** Index of the enclosing definition in the same extraction. */
  parent?: number
}

export type Ref = {
  kind: RefKind
  name: string
  line: number
  /** Index of the innermost definition the reference sits in; unset at file level. */
  from?: number
}

export type Extraction = { defs: Def[]; refs: Ref[]; imports: string[] }

/** Supplies a grammar's WASM: a path or the bytes. */
export type GrammarLoader = (grammar: Grammar) => Promise<string | Uint8Array>

const SIGNATURE_MAX = 160

const signatureOf = (text: string) => {
  const line = text.split("\n", 1)[0] ?? ""
  const flat = line.replace(/\s+/g, " ").trim()

  return flat.length > SIGNATURE_MAX ? `${flat.slice(0, SIGNATURE_MAX - 1)}…` : flat
}

const unquote = (text: string) => text.replace(/^["'`]|["'`]$/g, "")

type Span = { start: number; end: number }

const contains = (outer: Span, inner: Span) => outer.start <= inner.start && inner.end <= outer.end

type Candidate = {
  kind: string
  node: Node
  name: string
  owner?: string
  pattern: number
  scopeOnly: boolean
}

/**
 * Parses source files and pulls out definitions, references and imports with each language's queries. One per
 * process: grammars load once and are reused.
 */
export function createExtractor(load: GrammarLoader) {
  let ready: Promise<void> | undefined
  const languages = new Map<Grammar, Promise<{ parser: Parser; query: Query }>>()

  const init = () => (ready ??= Parser.init())

  const language = (grammar: Grammar) => {
    const existing = languages.get(grammar)

    if (existing) return existing

    const created = (async () => {
      await init()
      const source = await load(grammar)
      const lang = await Language.load(source)
      const parser = new Parser()
      parser.setLanguage(lang)

      return { parser, query: new Query(lang, QUERIES[grammar]) }
    })()
    languages.set(grammar, created)

    return created
  }

  async function extract(grammar: Grammar, source: string): Promise<Extraction> {
    const { parser, query } = await language(grammar)
    const tree = parser.parse(source)

    if (!tree) return { defs: [], refs: [], imports: [] }

    try {
      return collect(query, tree.rootNode)
    } finally {
      tree.delete()
    }
  }

  return { extract, language }
}

function collect(query: Query, root: Node): Extraction {
  const candidates = new Map<number, Candidate>()
  const refs: { kind: RefKind; name: string; node: Node }[] = []
  const imports: string[] = []

  for (const match of query.matches(root)) {
    const def = match.captures.find((capture) => capture.name.startsWith("def.") || capture.name.startsWith("scope."))
    const name = match.captures.find((capture) => capture.name === "name")

    if (def && name) {
      const owner = match.captures.find((capture) => capture.name === "owner")?.node.text
      const previous = candidates.get(def.node.id)

      // Several patterns can match one definition (a Go struct is also a type spec); the earliest pattern is the most
      // specific.
      if (!previous || match.patternIndex < previous.pattern)
        candidates.set(def.node.id, {
          kind: def.name.slice(def.name.indexOf(".") + 1),
          node: def.node,
          name: name.node.text,
          owner,
          pattern: match.patternIndex,
          scopeOnly: def.name.startsWith("scope."),
        })

      continue
    }

    for (const capture of match.captures) {
      if (capture.name === "import") imports.push(unquote(capture.node.text))

      if (capture.name.startsWith("ref."))
        refs.push({ kind: capture.name.slice(4) as RefKind, name: capture.node.text, node: capture.node })
    }
  }

  const ordered = [...candidates.values()].toSorted(
    (a, b) => a.node.startIndex - b.node.startIndex || b.node.endIndex - a.node.endIndex,
  )

  const spans = ordered.map((candidate) => ({ start: candidate.node.startIndex, end: candidate.node.endIndex }))

  // The innermost earlier candidate that contains this one.
  const parentOf = (index: number) => {
    for (let at = index - 1; at >= 0; at--) if (contains(spans[at], spans[index])) return at

    return undefined
  }

  const parents = ordered.map((_, index) => parentOf(index))
  const qualified: string[] = []
  const defs: Def[] = []
  const defIndex = new Map<number, number>()

  ordered.forEach((candidate, index) => {
    const parent = parents[index]
    const prefix = candidate.owner ?? (parent === undefined ? undefined : qualified[parent])
    qualified[index] = prefix ? `${prefix}.${candidate.name}` : candidate.name

    if (candidate.scopeOnly) return

    const inContainer = parent !== undefined && CONTAINERS.has(ordered[parent].kind)
    const kind = candidate.kind === "function" && (inContainer || candidate.owner) ? "method" : candidate.kind

    // The nearest enclosing definition that is itself emitted (scopes such as Rust impls are skipped).
    let emittedParent = parent

    while (emittedParent !== undefined && ordered[emittedParent].scopeOnly) emittedParent = parents[emittedParent]
    defIndex.set(index, defs.length)
    defs.push({
      kind: kind as Def["kind"],
      name: candidate.name,
      qualified: qualified[index],
      start: candidate.node.startPosition.row + 1,
      end: candidate.node.endPosition.row + 1,
      signature: signatureOf(candidate.node.text),
      parent: emittedParent === undefined ? undefined : defIndex.get(emittedParent),
    })
  })

  const emitted = ordered.flatMap((candidate, index) =>
    candidate.scopeOnly ? [] : [{ index: defIndex.get(index) ?? 0, span: spans[index] }],
  )

  const enclosing = (node: Node) => {
    const span = { start: node.startIndex, end: node.endIndex }
    let found: number | undefined

    for (const entry of emitted) {
      if (entry.span.start > span.start) break

      if (contains(entry.span, span)) found = entry.index
    }

    return found
  }

  return {
    defs,
    refs: refs.map((ref) => ({
      kind: ref.kind,
      name: ref.name,
      line: ref.node.startPosition.row + 1,
      from: enclosing(ref.node),
    })),
    imports: [...new Set(imports)],
  }
}
