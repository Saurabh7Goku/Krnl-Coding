/**
 * Turns the server's code graph views into what the Memory Graph draws: coloured, sized nodes and typed edges,
 * filtered by the kinds the person has switched on.
 */
export type GraphSymbol = {
  id: number
  kind: string
  name: string
  qualified: string
  path: string
  start_line: number
  end_line: number
  signature: string
}

export type GraphEdge = { src: number; dst: number; kind: string; confidence: string }

export type GraphView = {
  nodes: readonly GraphSymbol[]
  edges: readonly GraphEdge[]
  folders: readonly { id: string; files: number; symbols: number }[]
  folderLinks: readonly { src: string; dst: string; weight: number }[]
}

/** The kinds the viewer shows and filters by; tests are files and symbols in test files. */
export const NODE_KINDS = ["file", "class", "function", "method", "type", "test"] as const

export type NodeKind = (typeof NODE_KINDS)[number]

export const LINK_KINDS = ["calls", "imports", "inherits", "tests", "uses_type", "contains"] as const

export type LinkKind = (typeof LINK_KINDS)[number]

export const NODE_COLORS = {
  file: "#8fa3b0",
  class: "#b59cf5",
  function: "#e6e8e6",
  method: "#c9cfcb",
  type: "#9fb4a6",
  test: "#6fd3c1",
  folder: "#7d8580",
} as const satisfies { [K in NodeKind | "folder"]: string }

export const NODE_LABELS = {
  file: "Files",
  class: "Classes & interfaces",
  function: "Functions",
  method: "Methods",
  type: "Types",
  test: "Tests",
} as const satisfies { [K in NodeKind]: string }

export const LINK_LABELS = {
  calls: "Calls",
  imports: "Imports",
  inherits: "Inherits / implements",
  tests: "Tests",
  uses_type: "Uses type",
  contains: "Contains",
} as const satisfies { [K in LinkKind]: string }

const TEST_PATH =
  /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]*\.py$|Tests?\.(java|cs)$/

export const isTestPath = (path: string) => TEST_PATH.test(path)

const KIND_OF = {
  file: "file",
  class: "class",
  interface: "class",
  function: "function",
  method: "method",
  type: "type",
} as const satisfies { [kind: string]: NodeKind }

/** The viewer's kind for a symbol: anything in a test file is a test. */
export function viewKind(symbol: Pick<GraphSymbol, "kind" | "path">): NodeKind {
  if (isTestPath(symbol.path)) return "test"

  return symbol.kind in KIND_OF ? KIND_OF[symbol.kind as keyof typeof KIND_OF] : "function"
}

/** Edge kinds as the viewer groups them: implements draws with inherits. */
export const linkKind = (kind: string): LinkKind => {
  if (kind === "implements") return "inherits"

  return (LINK_KINDS as readonly string[]).includes(kind) ? (kind as LinkKind) : "calls"
}

export type DrawNode = { key: string; label: string; kind: NodeKind | "folder"; color: string; size: number }

export type DrawEdge = { key: string; source: string; target: string; kind: LinkKind; guessed: boolean }

export type Filters = { kinds: ReadonlySet<NodeKind>; links: ReadonlySet<LinkKind> }

export const allFilters = (): Filters => ({
  kinds: new Set(NODE_KINDS),
  links: new Set(LINK_KINDS.filter((kind) => kind !== "contains")),
})

const sizeFor = (degree: number, base = 4) => base + Math.min(14, Math.sqrt(degree) * 2.2)

/** A symbol's short label: the qualified name, or the file name for files. */
export const labelOf = (symbol: Pick<GraphSymbol, "kind" | "qualified" | "path">) =>
  symbol.kind === "file" ? symbol.path.slice(symbol.path.lastIndexOf("/") + 1) : symbol.qualified

/** Nodes and edges of a focused view, keeping only enabled kinds and edges whose ends both stay. */
export function buildFocusGraph(view: Pick<GraphView, "nodes" | "edges">, filters: Filters) {
  const kept = new Map(
    view.nodes.filter((node) => filters.kinds.has(viewKind(node))).map((node) => [node.id, node] as const),
  )
  const edges = view.edges.filter(
    (edge) => kept.has(edge.src) && kept.has(edge.dst) && edge.src !== edge.dst && filters.links.has(linkKind(edge.kind)),
  )
  const degree = new Map<number, number>()

  for (const edge of edges) {
    degree.set(edge.src, (degree.get(edge.src) ?? 0) + 1)
    degree.set(edge.dst, (degree.get(edge.dst) ?? 0) + 1)
  }

  const seen = new Set<string>()

  return {
    nodes: [...kept.values()].map(
      (node): DrawNode => ({
        key: String(node.id),
        label: labelOf(node),
        kind: viewKind(node),
        color: NODE_COLORS[viewKind(node)],
        size: sizeFor(degree.get(node.id) ?? 0),
      }),
    ),
    edges: edges.flatMap((edge): DrawEdge[] => {
      const key = `${edge.src}>${edge.dst}:${linkKind(edge.kind)}`

      if (seen.has(key)) return []
      seen.add(key)

      return [
        {
          key,
          source: String(edge.src),
          target: String(edge.dst),
          kind: linkKind(edge.kind),
          guessed: edge.confidence !== "exact",
        },
      ]
    }),
  }
}

/** The zoomed-out view: one node per folder, sized by its symbols, linked by how often their code refers across. */
export function buildFolderGraph(view: Pick<GraphView, "folders" | "folderLinks">, minWeight = 1) {
  const folders = view.folders.filter((folder) => folder.files > 0)
  const known = new Set(folders.map((folder) => folder.id))

  return {
    nodes: folders.map(
      (folder): DrawNode => ({
        key: `folder:${folder.id}`,
        label: `${folder.id.split("/").at(-1) ?? folder.id}/ ${compact(folder.files)}`,
        kind: "folder",
        color: NODE_COLORS.folder,
        size: 4 + Math.min(12, Math.sqrt(folder.symbols) / 2),
      }),
    ),
    edges: view.folderLinks
      .filter((link) => link.weight >= minWeight && known.has(link.src) && known.has(link.dst))
      .map(
        (link): DrawEdge => ({
          key: `folder:${link.src}>folder:${link.dst}`,
          source: `folder:${link.src}`,
          target: `folder:${link.dst}`,
          kind: "calls",
          guessed: true,
        }),
      ),
  }
}

/** How many nodes of each kind a view holds, for the filter list. */
export function kindCounts(nodes: readonly Pick<GraphSymbol, "kind" | "path">[]) {
  const counts = Object.fromEntries(NODE_KINDS.map((kind) => [kind, 0])) as Record<NodeKind, number>

  for (const node of nodes) counts[viewKind(node)] += 1

  return counts
}

/** "just now", "4 min ago", "3 h ago", "2 d ago". */
export function ago(time: number, now = Date.now()) {
  if (!time) return "never"
  const seconds = Math.max(0, Math.round((now - time) / 1000))

  if (seconds < 45) return "just now"

  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`

  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`

  return `${Math.round(seconds / 86_400)} d ago`
}

/** 12345 → "12.3k". */
export const compact = (value: number) =>
  value >= 10_000 ? `${(value / 1000).toFixed(value >= 100_000 ? 0 : 1)}k` : value.toLocaleString("en")

/** A stable position in the unit square for a key, so layouts start the same way each time. */
export function seedPosition(key: string) {
  let hash = 2166136261

  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)

  const x = ((hash >>> 0) % 10_000) / 10_000
  const y = ((Math.imul(hash, 2654435761) >>> 0) % 10_000) / 10_000

  return { x, y }
}
