import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createStatusBar } from "./model"

describe("status bar", () => {
  test("splits items by side and orders them", () => {
    createRoot((dispose) => {
      const bar = createStatusBar()
      bar.set({ id: "graph", text: "graph 4,812 symbols · fresh", align: "right" })
      bar.set({ id: "model", text: "Claude · Bedrock", order: 30 })
      bar.set({ id: "aws", text: "AWS SSO", tone: "ok", order: 10 })

      expect(bar.left().map((item) => item.id)).toEqual(["aws", "model"])
      expect(bar.right().map((item) => item.id)).toEqual(["graph"])
      dispose()
    })
  })

  test("replaces an item with the same id and removes it", () => {
    createRoot((dispose) => {
      const bar = createStatusBar()
      bar.set({ id: "aws", text: "AWS SSO · signed out", tone: "warn" })
      bar.set({ id: "aws", text: "AWS SSO", tone: "ok" })
      expect(bar.left()).toHaveLength(1)
      expect(bar.left()[0].tone).toBe("ok")

      bar.remove("aws")
      expect(bar.left()).toHaveLength(0)
      dispose()
    })
  })
})
