import { describe, expect, test } from "bun:test"
import {
  activeFilterCount,
  emptyFilters,
  filterModels,
  formatContext,
  formatPrice,
  sortModels,
  type FilterableModel,
} from "./krnl-filter"

const model = (
  name: string,
  options: Partial<{ reasoning: boolean; tools: boolean; image: boolean; context: number; price: number; date: string }>,
): FilterableModel => {
  const built: FilterableModel = {
    name,
    release_date: options.date,
    capabilities: {
      reasoning: options.reasoning ?? false,
      toolcall: options.tools ?? false,
      input: { image: options.image ?? false },
    },
    limit: { context: options.context ?? 8_000 },
  }

  if (options.price !== undefined) built.cost = { input: options.price }

  return built
}

const sonnet = model("Sonnet", { reasoning: true, tools: true, image: true, context: 200_000, price: 3, date: "2026-05-01" })

const haiku = model("Haiku", { tools: true, image: true, context: 200_000, price: 1, date: "2026-03-01" })

const llama = model("Llama", { tools: true, context: 128_000, price: 0.25, date: "2025-09-01" })

const local = model("Local", { context: 32_000 })

const all = [sonnet, haiku, llama, local]

describe("filterModels", () => {
  test("no filters keeps every model", () => {
    expect(filterModels(all, emptyFilters())).toEqual(all)
  })

  test("thinking keeps reasoning models", () => {
    expect(filterModels(all, { ...emptyFilters(), thinking: true })).toEqual([sonnet])
  })

  test("tools and vision combine", () => {
    expect(filterModels(all, { ...emptyFilters(), tools: true, vision: true })).toEqual([sonnet, haiku])
  })

  test("long context means 200k or more", () => {
    expect(filterModels(all, { ...emptyFilters(), longContext: true })).toEqual([sonnet, haiku])
  })

  test("price ceiling keeps cheaper and unpriced models", () => {
    expect(filterModels(all, { ...emptyFilters(), maxInputPrice: 1 })).toEqual([haiku, llama, local])
  })

  test("counts active filters", () => {
    expect(activeFilterCount({ ...emptyFilters(), tools: true, maxInputPrice: 3 })).toBe(2)
  })
})

describe("sortModels", () => {
  test("match keeps the order", () => {
    expect(sortModels(all, "match")).toEqual(all)
  })

  test("newest first, undated last", () => {
    expect(sortModels(all, "newest").map((m) => m.name)).toEqual(["Sonnet", "Haiku", "Llama", "Local"])
  })

  test("cheapest first, unpriced last", () => {
    expect(sortModels(all, "cheapest").map((m) => m.name)).toEqual(["Llama", "Haiku", "Sonnet", "Local"])
  })

  test("largest context first, ties by name", () => {
    expect(sortModels(all, "context").map((m) => m.name)).toEqual(["Haiku", "Sonnet", "Llama", "Local"])
  })
})

describe("format", () => {
  test("context", () => {
    expect(formatContext(200_000)).toBe("200k")
    expect(formatContext(1_000_000)).toBe("1M")
    expect(formatContext(1_500_000)).toBe("1.5M")
    expect(formatContext(512)).toBe("512")
  })

  test("price", () => {
    expect(formatPrice(undefined)).toBeUndefined()
    expect(formatPrice({ input: 0 })).toBe("free")
    expect(formatPrice({ input: 3 })).toBe("$3")
    expect(formatPrice({ input: 0.25 })).toBe("$0.25")
  })
})
