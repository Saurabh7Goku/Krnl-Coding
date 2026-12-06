import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { loadGrammar } from "#grammars"
import { createExtractor } from "../src/extract.js"
import { createIndexer } from "../src/indexer.js"
import { createQueries } from "../src/query.js"
import { createImportResolver } from "../src/resolve-imports.js"
import { openStore } from "../src/store.js"

const FILES = {
  "src/db.ts": `export class Db {\n  query(sql: string) { return sql }\n}\nexport function connect() { return new Db() }\n`,
  "src/users.ts": `import { connect } from "./db.js"\nexport function loadUser(id: string) {\n  return connect().query(id)\n}\nexport function listUsers() { return [loadUser("a")] }\n`,
  "src/api.ts": `import { listUsers } from "./users"\nexport function handler() { return listUsers() }\n`,
  "test/users.test.ts": `import { loadUser } from "../src/users.js"\nloadUser("x")\n`,
  "node_modules/dep/index.ts": `export function hidden() {}\n`,
  "src/huge.min.js": `function a(){}`,
}

let root: string
const extractor = createExtractor(loadGrammar)
const store = openStore(new Database(":memory:"))
const queries = createQueries(store)

const indexer = () =>
  createIndexer({
    root,
    store,
    extractor,
    list: async () => Object.keys(FILES),
  })

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "krnl-graph-"))

  for (const [file, content] of Object.entries(FILES)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await writeFile(path.join(root, file), content)
  }

  await indexer().sync()
})

afterAll(() => rm(root, { recursive: true, force: true }))

const names = (list: { symbol: { qualified: string } }[]) => list.map((entry) => entry.symbol.qualified).toSorted()

describe("index", () => {
  test("skips dependencies and generated files", () => {
    expect(queries.stats().files).toBe(4)
    expect(queries.skipped().map((entry) => entry.path)).toEqual(["src/huge.min.js"])
  })

  test("finds symbols by name, prefix and kind", () => {
    expect(queries.find({ query: "loadUser" })[0]).toMatchObject({ qualified: "loadUser", path: "src/users.ts", start_line: 2 })
    expect(queries.find({ query: "conn" }).map((symbol) => symbol.name)).toContain("connect")
    expect(queries.find({ query: "query", kind: "method" })[0]?.qualified).toBe("Db.query")
  })

  test("callers and callees across files through imports", () => {
    const [load] = queries.lookup("src/users.ts#loadUser")
    expect(names(queries.callers([load.id]))).toEqual(["listUsers", "test/users.test.ts"])
    expect(names(queries.callees([load.id]))).toEqual(["Db.query", "connect"])
    expect(names(queries.callers([load.id], 2))).toEqual(["handler", "listUsers", "test/users.test.ts"])
  })

  test("impact lists dependants and the tests among them", () => {
    const [connect] = queries.lookup("connect")
    const impact = queries.impact([connect.id])
    expect(impact.files.toSorted()).toEqual(["src/api.ts", "src/users.ts"])
    expect(impact.tests).toEqual(["test/users.test.ts"])
  })

  test("outline and lookup by line", () => {
    expect(queries.outline("src/db.ts").map((symbol) => `${symbol.start_line} ${symbol.qualified}`)).toEqual([
      "1 Db",
      "2 Db.query",
      "4 connect",
    ])
    expect(queries.lookup("src/db.ts:2")[0]?.qualified).toBe("Db.query")
  })

  test("map ranks the most depended-on code first within budget", () => {
    const map = queries.map({ budget: 200 })
    expect(map.split("\n")[0]).toBe("src/db.ts")
    expect(map).toContain("4: export function connect() { return new Db() }".replace("export ", ""))
    expect(map.length).toBeLessThanOrEqual(800)
  })
})

describe("incremental updates and notes", () => {
  test("a changed file is re-parsed and links follow", async () => {
    const note = queries.addNote({ target: "src/db.ts#connect", text: "Pool size is fixed at 4.", author: "agent" })
    const fileNote = queries.addNote({ target: "src/api.ts", text: "Public surface.", author: "user" })
    expect(queries.searchNotes({ query: "pool" }).map((entry) => entry.id)).toEqual([note])

    await writeFile(path.join(root, "src/db.ts"), `export class Db {}\nexport function connect(size = 8) { return new Db() }\n`)
    const run = indexer()
    await run.update(["src/db.ts"])
    expect(run.state().status).toBe("ready")
    expect(queries.find({ query: "Db.query" })).toEqual([])
    expect(queries.searchNotes({ staleOnly: true }).map((entry) => entry.id)).toEqual([note])
    expect(queries.notesFor(["src/api.ts"]).map((entry) => entry.id)).toEqual([fileNote])

    queries.updateNote(note, "Pool size defaults to 8.")
    expect(queries.searchNotes({ staleOnly: true })).toEqual([])
  })

  test("a deleted file leaves the graph on the next sync", async () => {
    await rm(path.join(root, "src/api.ts"))
    await createIndexer({ root, store, extractor, list: async () => Object.keys(FILES).filter((file) => file !== "src/api.ts") }).sync()
    expect(queries.find({ query: "handler" })).toEqual([])
    expect(queries.searchNotes({ staleOnly: true }).map((entry) => entry.target)).toEqual(["src/api.ts"])
  })
})

describe("import resolution", () => {
  const resolve = createImportResolver([
    "packages/util/src/brand.ts",
    "packages/app/src/brand.ts",
    "packages/core/src/tool/index.ts",
    "app/models/user.py",
    "app/models/__init__.py",
    "app/views.py",
    "cmd/server/main.go",
    "internal/store/store.go",
    "internal/store/cache.go",
    "src/db/mod.rs",
    "src/lib.rs",
    "src/main/java/com/acme/Repo.java",
  ])

  test("typescript relative, extension swap and index files", () => {
    expect(resolve("packages/core/src/a.ts", "./tool", "typescript")).toEqual(["packages/core/src/tool/index.ts"])
    expect(resolve("packages/util/src/x.ts", "./brand.js", "typescript")).toEqual(["packages/util/src/brand.ts"])
  })

  test("workspace packages by trailing segments", () => {
    expect(resolve("x.ts", "@opencode/util/brand", "typescript")).toEqual(["packages/util/src/brand.ts"])
    expect(resolve("x.ts", "react", "typescript")).toEqual([])
  })

  test("python relative and absolute", () => {
    expect(resolve("app/views.py", ".models.user", "python")).toEqual(["app/models/user.py"])
    expect(resolve("app/views.py", "app.models", "python")).toEqual(["app/models/__init__.py"])
  })

  test("go packages, rust modules, java classes", () => {
    expect(resolve("cmd/server/main.go", "github.com/acme/app/internal/store", "go").toSorted()).toEqual([
      "internal/store/cache.go",
      "internal/store/store.go",
    ])
    expect(resolve("src/lib.rs", "db", "rust")).toEqual(["src/db/mod.rs"])
    expect(resolve("src/lib.rs", "crate::db::Pool", "rust")).toEqual(["src/db/mod.rs"])
    expect(resolve("A.java", "com.acme.Repo", "java")).toEqual(["src/main/java/com/acme/Repo.java"])
  })
})
