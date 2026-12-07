import { describe, expect, test } from "bun:test"
import { normalizeBasePath, stripBasePath, withBasePath } from "./base-path"

describe("normalizeBasePath", () => {
  test("is empty at the root", () => {
    expect(normalizeBasePath(undefined)).toBe("")
    expect(normalizeBasePath("/")).toBe("")
    expect(normalizeBasePath("")).toBe("")
  })

  test("has a leading slash and no trailing slash", () => {
    expect(normalizeBasePath("/krnl/")).toBe("/krnl")
    expect(normalizeBasePath("krnl")).toBe("/krnl")
    expect(normalizeBasePath("//a/b//")).toBe("/a/b")
  })
})

describe("withBasePath", () => {
  test("leaves paths alone at the root", () => {
    expect(withBasePath("/new-session?x=1", "")).toBe("/new-session?x=1")
  })

  test("prefixes paths with the base", () => {
    expect(withBasePath("/", "/krnl")).toBe("/krnl/")
    expect(withBasePath("/server/a/session/b#m", "/krnl")).toBe("/krnl/server/a/session/b#m")
  })
})

describe("stripBasePath", () => {
  test("leaves paths alone at the root", () => {
    expect(stripBasePath("/new-session", "")).toBe("/new-session")
  })

  test("removes the base", () => {
    expect(stripBasePath("/krnl", "/krnl")).toBe("/")
    expect(stripBasePath("/krnl/", "/krnl")).toBe("/")
    expect(stripBasePath("/krnl?draftId=1", "/krnl")).toBe("/?draftId=1")
    expect(stripBasePath("/krnl/new-session#top", "/krnl")).toBe("/new-session#top")
  })

  test("keeps paths outside the base", () => {
    expect(stripBasePath("/krnl-other/x", "/krnl")).toBe("/krnl-other/x")
    expect(stripBasePath("/elsewhere", "/krnl")).toBe("/elsewhere")
  })

  test("round-trips with withBasePath", () => {
    for (const path of ["/", "/new-session", "/server/a/session/b?q=1#h"])
      expect(stripBasePath(withBasePath(path, "/krnl"), "/krnl")).toBe(path)
  })
})
