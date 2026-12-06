import Graph from "graphology"
import forceAtlas2 from "graphology-layout-forceatlas2"
import FA2Layout from "graphology-layout-forceatlas2/worker"
import Sigma from "sigma"
import { createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import { seedPosition, type DrawEdge, type DrawNode, type LinkKind } from "./model"

const ACCENT = "#c6f432"

const DIMMED = "#262b2d"

const EDGE_COLORS = {
  calls: "#3b4448",
  imports: "#4b5d6a",
  inherits: "#6d5ca6",
  tests: "#2e7d70",
  uses_type: "#3f4c45",
  contains: "#2a2f31",
} as const satisfies { [K in LinkKind]: string }

/** Larger graphs lay out in a worker so the window stays responsive; small ones settle synchronously. */
const WORKER_THRESHOLD = 160

const WORKER_RUN_MS = 1800

/** Focus views this small show every label; bigger ones let sigma thin them out. */
const ALL_LABELS = 48

const FONT = '"JetBrains Mono Variable", "JetBrains Mono", Consolas, monospace'

/** Hover label in the Kernel look: dark panel, hairline border, light text (sigma draws a white box by default). */
function drawHover(
  context: CanvasRenderingContext2D,
  data: { x: number; y: number; size: number; label?: string | null; color: string },
) {
  if (!data.label) return
  context.font = `500 11px ${FONT}`
  const width = context.measureText(data.label).width + 12
  const x = data.x + data.size + 4
  const y = data.y - 10
  context.fillStyle = "#111314"
  context.strokeStyle = "#3a4044"
  context.lineWidth = 1
  context.fillRect(x, y, width, 20)
  context.strokeRect(x + 0.5, y + 0.5, width - 1, 19)
  context.fillStyle = "#e6e8e6"
  context.fillText(data.label, x + 6, y + 14)
}

export type CanvasHandle = { zoomIn: () => void; zoomOut: () => void; fit: () => void }

export function GraphCanvas(props: {
  nodes: readonly DrawNode[]
  edges: readonly DrawEdge[]
  selected?: string
  /** Called with a node key on click, or undefined on a click on empty space. */
  onSelect: (key: string | undefined) => void
  /** Double click: focus the graph on this node. */
  onOpen: (key: string) => void
  ref?: (handle: CanvasHandle) => void
}) {
  let container: HTMLDivElement | undefined
  let renderer: Sigma | undefined
  let layout: FA2Layout | undefined
  let stopTimer: ReturnType<typeof setTimeout> | undefined
  const graph = new Graph({ type: "directed", multi: false, allowSelfLoops: false })
  const [hovered, setHovered] = createSignal<string>()

  /** The node the eye is on: the hovered one, else the selected one. */
  const spotlight = () => hovered() ?? props.selected

  const neighbours = () => {
    const key = spotlight()

    return key && graph.hasNode(key) ? new Set([key, ...graph.neighbors(key)]) : undefined
  }

  const stopLayout = () => {
    clearTimeout(stopTimer)
    layout?.kill()
    layout = undefined
  }

  const load = () => {
    stopLayout()
    graph.clear()

    for (const node of props.nodes) {
      const seed = seedPosition(node.key)
      graph.addNode(node.key, { label: node.label, color: node.color, size: node.size, x: seed.x * 100, y: seed.y * 100, kind: node.kind })
    }

    for (const edge of props.edges)
      if (graph.hasNode(edge.source) && graph.hasNode(edge.target) && !graph.hasEdge(edge.source, edge.target))
        graph.addDirectedEdgeWithKey(edge.key, edge.source, edge.target, {
          color: EDGE_COLORS[edge.kind],
          size: edge.guessed ? 0.6 : 1,
          kind: edge.kind,
          type: "arrow",
        })

    if (graph.order === 0) return
    const settings = { ...forceAtlas2.inferSettings(graph), barnesHutOptimize: graph.order > 400, gravity: 1.2 }

    // Small graphs settle synchronously and can afford overlap prevention, so bubbles never sit on each other.
    if (graph.order <= WORKER_THRESHOLD) {
      forceAtlas2.assign(graph, { iterations: 160, settings })
      forceAtlas2.assign(graph, { iterations: 60, settings: { ...settings, adjustSizes: true } })
      renderer?.getCamera().animatedReset({ duration: 250 })

      return
    }

    layout = new FA2Layout(graph, { settings })
    layout.start()
    stopTimer = setTimeout(() => {
      stopLayout()
      renderer?.getCamera().animatedReset({ duration: 300 })
    }, WORKER_RUN_MS)
  }

  onMount(() => {
    if (!container) return

    renderer = new Sigma(graph, container, {
      renderEdgeLabels: false,
      defaultEdgeType: "arrow",
      labelFont: FONT,
      defaultDrawNodeHover: drawHover,
      labelSize: 11,
      labelWeight: "400",
      labelColor: { color: "#c9cfcb" },
      labelDensity: 0.6,
      labelGridCellSize: 90,
      labelRenderedSizeThreshold: 7,
      zIndex: true,
      minCameraRatio: 0.05,
      maxCameraRatio: 8,
      nodeReducer: (node, data) => {
        const near = neighbours()
        const focused = node === props.selected

        if (focused) return { ...data, color: ACCENT, zIndex: 2, forceLabel: true }

        if (!near) return graph.order <= ALL_LABELS ? { ...data, forceLabel: true } : data

        return near.has(node)
          ? { ...data, zIndex: 1, forceLabel: node === hovered() || graph.order <= ALL_LABELS }
          : { ...data, color: DIMMED, label: "", zIndex: 0 }
      },
      edgeReducer: (edge, data) => {
        const key = spotlight()

        if (!key) return data
        const [source, target] = graph.extremities(edge)

        return source === key || target === key
          ? { ...data, color: key === props.selected ? ACCENT : "#7d8580", size: 1.4, zIndex: 1 }
          : { ...data, hidden: true }
      },
    })

    renderer.on("clickNode", ({ node }) => props.onSelect(node))
    renderer.on("clickStage", () => props.onSelect(undefined))
    renderer.on("doubleClickNode", (event) => {
      event.preventSigmaDefault()
      props.onOpen(event.node)
    })
    renderer.on("enterNode", ({ node }) => {
      setHovered(node)
      container?.style.setProperty("cursor", "pointer")
    })
    renderer.on("leaveNode", () => {
      setHovered(undefined)
      container?.style.removeProperty("cursor")
    })

    const camera = () => renderer?.getCamera()
    props.ref?.({
      zoomIn: () => void camera()?.animatedZoom({ duration: 200 }),
      zoomOut: () => void camera()?.animatedUnzoom({ duration: 200 }),
      fit: () => void camera()?.animatedReset({ duration: 250 }),
    })
    load()
  })

  createEffect(on(() => [props.nodes, props.edges], () => renderer && load(), { defer: true }))

  // Re-run the reducers when the highlight changes; no re-layout.
  createEffect(on([hovered, () => props.selected], () => renderer?.refresh({ skipIndexation: true })))

  onCleanup(() => {
    stopLayout()
    renderer?.kill()
  })

  return <div ref={container} data-slot="krnl-graph-canvas" />
}
