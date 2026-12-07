/// <reference path="../../../codegraph/src/wasm.d.ts" />
// The grammar loader imports .wasm files; codegraph declares that module shape.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { loadGrammar } from "@krnl/codegraph/grammars.bun"
import { createExtractor } from "@krnl/codegraph/extract"
import { createIndexer } from "@krnl/codegraph/indexer"
import { createQueries } from "@krnl/codegraph/query"
import { openStore } from "@krnl/codegraph/store"
import { CheckAffected } from "@krnl/core/checks/affected"

const FILES = {
  "src/cart.ts": `export function total(items: number[]) {\n  return items.length\n}\n`,
  "src/cart.test.ts": `import { total } from "./cart"\ntest("total", () => {\n  total([1])\n})\n`,
  "src/unrelated.ts": `export function other() {\n  return 1\n}\n`,
}

let root: string
const store = openStore(new Database(":memory:"))
const queries = createQueries(store)

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "krnl-affected-"))

  for (const [file, content] of Object.entries(FILES)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await writeFile(path.join(root, file), content)
  }

  await createIndexer({ root, store, extractor: createExtractor(loadGrammar), list: async () => Object.keys(FILES) }).sync()
})

afterAll(() => rm(root, { recursive: true, force: true }))

test("the tests that reach an edited file", () => {
  expect(CheckAffected.tests(queries, ["src/cart.ts"])).toEqual(["src/cart.test.ts"])
})

test("no tests for a file nothing tests", () => {
  expect(CheckAffected.tests(queries, ["src/unrelated.ts"])).toEqual([])
})

test("windows separators and unknown files", () => {
  expect(CheckAffected.tests(queries, ["src\\cart.ts", "src/missing.ts"])).toEqual(["src/cart.test.ts"])
})
