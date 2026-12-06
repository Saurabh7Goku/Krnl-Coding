/**
 * Krnl's model picker filters and sorts: narrow the catalog by what a model can do (thinking, tools, vision, a long
 * context) and by price, then order it by match, release date, price or context size.
 */
export type FilterableModel = {
  name: string
  release_date?: string
  capabilities: { reasoning: boolean; toolcall: boolean; input: { image: boolean } }
  limit: { context: number }
  cost?: { input: number }
}

export type ModelFilters = {
  thinking: boolean
  tools: boolean
  vision: boolean
  longContext: boolean
  /** Highest input price per million tokens to show; unset shows every price. */
  maxInputPrice?: number
}

export type ModelSort = "match" | "newest" | "cheapest" | "context"

/** The context size the "200k+" filter asks for. */
export const LONG_CONTEXT = 200_000

export const emptyFilters = (): ModelFilters => ({ thinking: false, tools: false, vision: false, longContext: false })

export const SORTS = ["match", "newest", "cheapest", "context"] as const satisfies readonly ModelSort[]

export const SORT_LABELS = {
  match: "Best match",
  newest: "Newest",
  cheapest: "Cheapest",
  context: "Largest context",
} as const satisfies { [K in ModelSort]: string }

/** Price ceilings offered, in dollars per million input tokens. */
export const PRICE_STEPS = [1, 3, 10] as const

export function activeFilterCount(filters: ModelFilters) {
  return (
    Number(filters.thinking) +
    Number(filters.tools) +
    Number(filters.vision) +
    Number(filters.longContext) +
    Number(filters.maxInputPrice !== undefined)
  )
}

export function matchesFilters(model: FilterableModel, filters: ModelFilters) {
  if (filters.thinking && !model.capabilities.reasoning) return false

  if (filters.tools && !model.capabilities.toolcall) return false

  if (filters.vision && !model.capabilities.input.image) return false

  if (filters.longContext && model.limit.context < LONG_CONTEXT) return false

  // A model without a listed price is kept: its price is unknown, not high.
  if (filters.maxInputPrice !== undefined && model.cost && model.cost.input > filters.maxInputPrice) return false

  return true
}

export const filterModels = <T extends FilterableModel>(models: readonly T[], filters: ModelFilters) =>
  activeFilterCount(filters) === 0 ? [...models] : models.filter((model) => matchesFilters(model, filters))

const released = (model: FilterableModel) => {
  const time = model.release_date ? Date.parse(model.release_date) : Number.NaN

  return Number.isNaN(time) ? 0 : time
}

/** Unpriced models sort after priced ones when sorting by price. */
const price = (model: FilterableModel) => model.cost?.input ?? Number.POSITIVE_INFINITY

const comparators = {
  newest: (a: FilterableModel, b: FilterableModel) => released(b) - released(a),
  cheapest: (a: FilterableModel, b: FilterableModel) => price(a) - price(b),
  context: (a: FilterableModel, b: FilterableModel) => b.limit.context - a.limit.context,
} as const

/** Keeps the incoming order for "match"; otherwise a stable sort, ties broken by name. */
export function sortModels<T extends FilterableModel>(models: readonly T[], sort: ModelSort): T[] {
  if (sort === "match") return [...models]
  const compare = comparators[sort]

  return models.toSorted((a, b) => compare(a, b) || a.name.localeCompare(b.name))
}

/** A short context size for a row: 200k, 1M. */
export function formatContext(tokens: number) {
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`

  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`

  return String(tokens)
}

/** The input price per million tokens for a row: $3, $0.25, free. */
export function formatPrice(cost: { input: number } | undefined) {
  if (!cost) return undefined

  if (cost.input === 0) return "free"

  return `$${Number(cost.input.toFixed(cost.input < 1 ? 2 : 1))}`
}
