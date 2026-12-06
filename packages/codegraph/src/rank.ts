/**
 * Personalised PageRank over a weighted directed graph, as Aider ranks a repository map: a file many important files
 * depend on ranks high, and the files in `focus` (those the conversation mentions) pull rank toward their neighbours.
 */
export function pageRank(input: {
  nodes: readonly number[]
  edges: readonly { src: number; dst: number; weight: number }[]
  focus?: ReadonlySet<number>
  damping?: number
  iterations?: number
}): Map<number, number> {
  const damping = input.damping ?? 0.85
  const iterations = input.iterations ?? 40
  const count = input.nodes.length
  const index = new Map(input.nodes.map((node, at) => [node, at]))

  if (count === 0) return new Map()

  const focused = input.nodes.filter((node) => input.focus?.has(node))
  const personal = new Float64Array(count)

  if (focused.length > 0) for (const node of focused) personal[index.get(node) ?? 0] = 1 / focused.length
  else personal.fill(1 / count)

  const outWeight = new Float64Array(count)
  const links: { from: number; to: number; weight: number }[] = []

  for (const edge of input.edges) {
    const from = index.get(edge.src)
    const to = index.get(edge.dst)

    if (from === undefined || to === undefined || from === to) continue
    links.push({ from, to, weight: edge.weight })
    outWeight[from] += edge.weight
  }

  let rank = Float64Array.from(personal)

  for (let step = 0; step < iterations; step++) {
    const next = new Float64Array(count)
    let dangling = 0

    for (let node = 0; node < count; node++) if (outWeight[node] === 0) dangling += rank[node]

    for (const link of links) next[link.to] += (damping * rank[link.from] * link.weight) / outWeight[link.from]

    for (let node = 0; node < count; node++) next[node] += (1 - damping + damping * dangling) * personal[node]
    rank = next
  }

  return new Map(input.nodes.map((node, at) => [node, rank[at]]))
}
