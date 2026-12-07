import { afterAll, beforeAll, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { loadGrammar } from "#grammars"
import { createExtractor } from "../src/extract.js"
import { createIndexer } from "../src/indexer.js"
import { createQueries } from "../src/query.js"
import { openStore } from "../src/store.js"
import { verifyCallers, type FoundReference } from "../src/verify.js"

// Two functions named `save`; `checkout` calls the one in a.ts, `report` only mentions b.ts's in a comment.
const FILES = {
  "src/a.ts": `export function save(x: number) {\n  return x\n}\n`,
  "src/b.ts": `export function save(y: string) {\n  return y\n}\n`,
  "src/cart.ts": `import { save } from "./a"\nexport function checkout() {\n  return save(1)\n}\nexport function report() {\n  // save(2) is done elsewhere\n  return 0\n}\n`,
  "src/late.ts": `import * as a from "./a"\nexport function later() {\n  const f = a\n  return f.save(3)\n}\n`,
}

let root: string
const store = openStore(new Database(":memory:"))
const queries = createQueries(store)

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "krnl-verify-"))

  for (const [file, content] of Object.entries(FILES)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await writeFile(path.join(root, file), content)
  }

  await createIndexer({ root, store, extractor: createExtractor(loadGrammar), list: async () => Object.keys(FILES) }).sync()
})

afterAll(() => rm(root, { recursive: true, force: true }))

const saveIn = (file: string) => queries.find({ query: "save" }).find((symbol) => symbol.path === file)!

test("a language server's references replace name guesses", async () => {
  const target = saveIn("src/a.ts")
  const asked: { file: string; line: number; character: number }[] = []
  // What a real server answers for a.ts's save: the call in checkout and the member call in later.
  const references = async (file: string, position: { line: number; character: number }) => {
    asked.push({ file, ...position })

    return [
      { path: "src/a.ts", line: 0 },
      { path: "src/cart.ts", line: 0 },
      { path: "src/cart.ts", line: 2 },
      { path: "src/late.ts", line: 3 },
    ] satisfies FoundReference[]
  }

  expect(await verifyCallers({ store, root, symbolId: target.id, references })).toBe("exact")
  expect(asked[0]).toMatchObject({ file: path.join(root, "src/a.ts"), line: 0, character: 16 })
  const callers = queries.callers([target.id])
  expect(callers.map((entry) => [entry.symbol.qualified, entry.confidence]).toSorted()).toEqual([
    ["checkout", "exact"],
    ["later", "exact"],
  ])
  // Asked once until the graph is resolved again.
  await verifyCallers({ store, root, symbolId: target.id, references })
  expect(asked).toHaveLength(1)
})

test("without a server the name-based links stay", async () => {
  const target = saveIn("src/b.ts")
  const before = queries.callers([target.id])

  expect(await verifyCallers({ store, root, symbolId: target.id, references: async () => undefined })).toBe("unavailable")
  expect(queries.callers([target.id])).toEqual(before)
})
