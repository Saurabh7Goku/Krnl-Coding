import { createRoot } from "solid-js"
import { createStore, produce } from "solid-js/store"

/** One entry in Krnl's status bar. Features (AWS sign-in, the code graph, the model) register their own. */
export type StatusItem = {
  id: string
  text: string
  /** "ok" shows in the accent colour with a dot, "warn"/"error" in their theme colours. */
  tone?: "muted" | "ok" | "warn" | "error"
  /** Left items sit after one another; right items are pushed to the end. */
  align?: "left" | "right"
  /** Lower first. Defaults to 100. */
  order?: number
  title?: string
  onClick?: () => void
}

export function createStatusBar() {
  const [items, setItems] = createStore<Record<string, StatusItem>>({})

  const sorted = (align: "left" | "right") =>
    Object.values(items)
      .filter((item) => (item.align ?? "left") === align)
      .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id))

  return {
    set(item: StatusItem) {
      setItems(item.id, item)
    },
    remove(id: string) {
      setItems(
        produce((draft) => {
          delete draft[id]
        }),
      )
    },
    left: () => sorted("left"),
    right: () => sorted("right"),
  }
}

export type StatusBar = ReturnType<typeof createStatusBar>

/** The app-wide status bar registry. */
export const statusBar: StatusBar = createRoot(() => createStatusBar())
