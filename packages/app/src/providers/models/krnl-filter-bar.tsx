import { For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import {
  activeFilterCount,
  emptyFilters,
  PRICE_STEPS,
  SORT_LABELS,
  SORTS,
  type ModelFilters,
  type ModelSort,
} from "./krnl-filter"
import "./krnl-filter-bar.css"

type Toggle = "thinking" | "tools" | "vision" | "longContext"

const TOGGLES = [
  { key: "thinking", label: "Thinking", title: "Models that reason before answering" },
  { key: "tools", label: "Tools", title: "Models that can call tools" },
  { key: "vision", label: "Vision", title: "Models that read images" },
  { key: "longContext", label: "200k+", title: "Context window of 200k tokens or more" },
] as const satisfies readonly { key: Toggle; label: string; title: string }[]

/** The picker's filters and sort, kept for the app's life so reopening the picker keeps them. */
const [state, setState] = createStore<{ filters: ModelFilters; sort: ModelSort }>({
  filters: emptyFilters(),
  sort: "match",
})

export const modelPickerState = state

export const clearModelFilters = () => setState("filters", emptyFilters())

export function toggleModelFilter(key: Toggle) {
  setState("filters", key, (value) => !value)
}

export function KrnlFilterBar(props: { shown: number; total: number }) {
  const cyclePrice = () => {
    const current = state.filters.maxInputPrice
    const index = current === undefined ? -1 : PRICE_STEPS.findIndex((step) => step === current)
    setState("filters", "maxInputPrice", PRICE_STEPS[index + 1])
  }

  const cycleSort = () => setState("sort", SORTS[(SORTS.indexOf(state.sort) + 1) % SORTS.length])

  return (
    <div data-component="krnl-filter-bar" role="toolbar" aria-label="Filter models">
      <For each={TOGGLES}>
        {(toggle) => (
          <button
            type="button"
            data-slot="krnl-chip"
            aria-pressed={state.filters[toggle.key]}
            title={`${toggle.title} (Alt+${TOGGLES.indexOf(toggle) + 1})`}
            onClick={() => toggleModelFilter(toggle.key)}
          >
            {toggle.label}
          </button>
        )}
      </For>
      <button
        type="button"
        data-slot="krnl-chip"
        aria-pressed={state.filters.maxInputPrice !== undefined}
        title="Highest input price per million tokens (click to change)"
        onClick={cyclePrice}
      >
        {state.filters.maxInputPrice === undefined ? "Any price" : `≤ $${state.filters.maxInputPrice}/M`}
      </button>
      <Show when={activeFilterCount(state.filters) > 0}>
        <button type="button" data-slot="krnl-chip-clear" onClick={() => setState("filters", emptyFilters())}>
          Clear
        </button>
      </Show>
      <span data-slot="krnl-filter-spacer" />
      <span data-slot="krnl-filter-count">
        {props.shown === props.total ? `${props.total} models` : `${props.shown} of ${props.total}`}
      </span>
      <button type="button" data-slot="krnl-sort" title="Change the order (Alt+S)" onClick={cycleSort}>
        ↕ {SORT_LABELS[state.sort]}
      </button>
    </div>
  )
}

/** Alt+1..4 toggle the capability filters and Alt+S changes the order, while the search field keeps focus. */
export function handleFilterKey(event: KeyboardEvent) {
  if (!event.altKey || event.ctrlKey || event.metaKey) return false
  const index = Number(event.key) - 1
  const toggle = TOGGLES[index]

  if (toggle) {
    toggleModelFilter(toggle.key)

    return true
  }

  if (event.key.toLowerCase() === "s") {
    setState("sort", SORTS[(SORTS.indexOf(state.sort) + 1) % SORTS.length])

    return true
  }

  return false
}
