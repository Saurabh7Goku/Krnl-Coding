import { describe, expect, test } from "bun:test"
import {
  ago,
  allFilters,
  buildFocusGraph,
  buildFolderGraph,
  compact,
  kindCounts,
  labelOf,
  linkKind,
  seedPosition,
  viewKind,
  type GraphSymbol,
} from "./model"

const symbol = (id: number, kind: string, qualified: string, path = "src/a.ts"): GraphSymbol => ({
  id,
  kind,
  name: qualified.split(".").at(-1) ?? qualified,
  qualified,
  path,
  start_line: 1,
  end_line: 2,
  signature: "",
})

const nodes = [
  symbol(1, "file", "src/a.ts"),
  symbol(2, "function", "load"),
  symbol(3, "class", "Store"),
  symbol(4, "method", "Store.save"),
  symbol(5, "function", "check", "src/a.test.ts"),
]

const edges = [
  { src: 1, dst: 2, kind: "contains", confidence: "candidate" },
  { src: 2, dst: 4, kind: "calls", confidence: "candidate" },
  { src: 5, dst: 2, kind: "calls", confidence: "exact" },
  { src: 5, dst: 2, kind: "calls", confidence: "candidate" },
  { src: 3, dst: 3, kind: "inherits", confidence: "candidate" },
]

describe("kinds", () => {
  test("tests are anything in a test file; interfaces draw as classes", () => {
    expect(viewKind(symbol(9, "function", "x", "pkg/x_test.go"))).toBe("test")
    expect(viewKind(symbol(9, "interface", "Shape"))).toBe("class")
    expect(linkKind("implements")).toBe("inherits")
    expect(labelOf(symbol(1, "file", "src/deep/a.ts", "src/deep/a.ts"))).toBe("a.ts")
  })

  test("counts per viewer kind", () => {
    expect(kindCounts(nodes)).toEqual({ file: 1, class: 1, function: 1, method: 1, type: 0, test: 1 })
  })
})

describe("focus graph", () => {
  test("hides contains links by default, drops self-links and duplicates", () => {
    const graph = buildFocusGraph({ nodes, edges }, allFilters())
    expect(graph.nodes).toHaveLength(5)
    expect(graph.edges.map((edge) => edge.key)).toEqual(["2>4:calls", "5>2:calls"])
    expect(graph.edges[1]?.guessed).toBe(false)
  })

  test("switching off a kind removes its nodes and their links", () => {
    const filters = allFilters()
    const kinds = new Set(filters.kinds)
    kinds.delete("test")
    const graph = buildFocusGraph({ nodes, edges }, { kinds, links: filters.links })
    expect(graph.nodes.map((node) => node.key)).not.toContain("5")
    expect(graph.edges.map((edge) => edge.key)).toEqual(["2>4:calls"])
  })

  test("busier nodes draw bigger", () => {
    const graph = buildFocusGraph({ nodes, edges }, allFilters())
    const size = (key: string) => graph.nodes.find((node) => node.key === key)?.size ?? 0
    expect(size("2")).toBeGreaterThan(size("3"))
  })
})

test("folder overview keeps known folders and weighted links", () => {
  const graph = buildFolderGraph(
    {
      folders: [
        { id: "src", files: 3, symbols: 40 },
        { id: "lib", files: 1, symbols: 4 },
        { id: "empty", files: 0, symbols: 0 },
      ],
      folderLinks: [
        { src: "src", dst: "lib", weight: 5 },
        { src: "src", dst: "gone", weight: 9 },
        { src: "lib", dst: "src", weight: 1 },
      ],
    },
    2,
  )

  expect(graph.nodes.map((node) => node.key)).toEqual(["folder:src", "folder:lib"])
  expect(graph.edges.map((edge) => edge.key)).toEqual(["folder:src>folder:lib"])
})

test("formatting", () => {
  expect(ago(0)).toBe("never")
  expect(ago(1_000_000, 1_000_000 + 30_000)).toBe("just now")
  expect(ago(0 + 1, 1 + 5 * 60_000)).toBe("5 min ago")
  expect(compact(950)).toBe("950")
  expect(compact(12_345)).toBe("12.3k")
  expect(compact(204_214)).toBe("204k")
  expect(seedPosition("a")).toEqual(seedPosition("a"))
  expect(seedPosition("a")).not.toEqual(seedPosition("b"))
})
