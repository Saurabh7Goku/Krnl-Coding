import { describe, expect, test } from "bun:test"
import {
  decodeFile,
  diskChange,
  fuzzyScore,
  languageFor,
  lineBreakOf,
  relativePath,
  tabLabels,
} from "./model"

describe("languages", () => {
  test("by extension, case-insensitive, unknown is plain", () => {
    expect(languageFor("src/App.TSX")).toBe("tsx")
    expect(languageFor("a/b.py")).toBe("python")
    expect(languageFor("Makefile")).toBe("plain")
    expect(languageFor(".gitignore")).toBe("plain")
  })
})

test("line breaks follow the file", () => {
  expect(lineBreakOf("a\r\nb\r\nc")).toBe("\r\n")
  expect(lineBreakOf("a\nb\r\nc\n")).toBe("\n")
  expect(lineBreakOf("one line")).toBe("\n")
})

test("binary detection", () => {
  expect(decodeFile(new TextEncoder().encode("héllo"))).toEqual({ kind: "text", text: "héllo" })
  expect(decodeFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1]))).toEqual({ kind: "binary" })
  expect(decodeFile(new Uint8Array([0xff, 0xfe, 0xfd]))).toEqual({ kind: "binary" })
})

describe("disk changes", () => {
  test("clean buffers reload, dirty ones conflict, equal edits converge", () => {
    expect(diskChange({ base: "a", text: "a" }, "a")).toBe("same")
    expect(diskChange({ base: "a", text: "a" }, "b")).toBe("reload")
    expect(diskChange({ base: "a", text: "mine" }, "theirs")).toBe("conflict")
    expect(diskChange({ base: "a", text: "same" }, "same")).toBe("converged")
    expect(diskChange({ base: "a", text: "mine" }, "a")).toBe("same")
  })
})

test("relative paths on Windows, any case and slash style", () => {
  expect(relativePath("C:\\Saurabh\\krnl", "c:/saurabh/krnl/packages/app/x.ts")).toBe("packages/app/x.ts")
  expect(relativePath("C:\\Saurabh\\krnl\\", "C:\\Saurabh\\krnl\\a.ts")).toBe("a.ts")
  expect(relativePath("C:\\a", "D:\\b\\c.ts")).toBe("D:/b/c.ts")
})

test("tab labels add folders only when names clash", () => {
  expect(tabLabels(["src/app/index.ts", "src/ui/index.ts", "README.md"])).toEqual(["app/index.ts", "ui/index.ts", "README.md"])
})

test("quick open prefers file-name and adjacent matches", () => {
  const paths = ["packages/app/src/graph/dialog.tsx", "packages/ui/src/context/dialog.tsx", "docs/digital.md"]
  const ranked = [...paths].sort((a, b) => fuzzyScore("gdialog", b) - fuzzyScore("gdialog", a))
  expect(ranked[0]).toBe("packages/app/src/graph/dialog.tsx")
  expect(fuzzyScore("zzz", paths[0] ?? "")).toBe(-1)
  expect(fuzzyScore("", "x")).toBe(0)
  expect(fuzzyScore("lsp manager", "packages/lsp/src/manager.ts")).toBeGreaterThan(0)
})

test("multi-word quick open ranks paths containing every word first", () => {
  const paths = [
    "packages/cli-rs/crates/tui/tests/all/plugin_manager.rs",
    "packages/lsp/src/manager.ts",
    "script/oxlint/anti-slop/no-manual-tagged-construction.ts",
  ]

  const ranked = [...paths].sort((a, b) => fuzzyScore("lsp manager", b) - fuzzyScore("lsp manager", a))
  expect(ranked[0]).toBe("packages/lsp/src/manager.ts")
})
