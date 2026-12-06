import { describe, expect, test } from "bun:test"
import { loadGrammar } from "#grammars"
import { createExtractor } from "../src/extract.js"
import { grammarFor, isTestPath } from "../src/languages.js"

const extractor = createExtractor(loadGrammar)

const defs = async (file: string, source: string) => {
  const grammar = grammarFor(file)

  if (!grammar) throw new Error(`no grammar for ${file}`)

  return extractor.extract(grammar, source)
}

const summary = (result: Awaited<ReturnType<typeof defs>>) => result.defs.map((def) => `${def.kind} ${def.qualified}`)

const calls = (result: Awaited<ReturnType<typeof defs>>) =>
  result.refs
    .filter((ref) => ref.kind === "call" || ref.kind === "member")
    .map((ref) => `${ref.from === undefined ? "<file>" : result.defs[ref.from].qualified} -> ${ref.name}`)

describe("typescript", () => {
  const source = `import { helper } from "./helper.js"
export * from "./more"
export interface Shape { area(): number }
export type Id = string
export abstract class Base {}
export class Store extends Base implements Shape {
  area() { return helper(1) }
  save(id: Id) { this.area(); return new Map() }
}
export const run = async (store: Store) => store.save("x")
function plain() { run(new Store()) }
`

  test("definitions with qualified names", async () => {
    expect(summary(await defs("a.ts", source))).toEqual([
      "interface Shape",
      "type Id",
      "class Base",
      "class Store",
      "method Store.area",
      "method Store.save",
      "function run",
      "function plain",
    ])
  })

  test("calls know their caller", async () => {
    expect(calls(await defs("a.ts", source))).toEqual([
      "Store.area -> helper",
      "Store.save -> area",
      "Store.save -> Map",
      "run -> save",
      "plain -> run",
      "plain -> Store",
    ])
  })

  test("imports, heritage and lines", async () => {
    const result = await defs("a.ts", source)
    expect(result.imports).toEqual(["./helper.js", "./more"])
    expect(result.refs.filter((ref) => ref.kind === "inherits").map((ref) => ref.name)).toEqual(["Base"])
    expect(result.refs.filter((ref) => ref.kind === "implements").map((ref) => ref.name)).toEqual(["Shape"])
    const store = result.defs.find((def) => def.name === "Store")
    expect(store?.start).toBe(6)
    expect(store?.end).toBe(9)
    expect(store?.signature).toBe("class Store extends Base implements Shape {")
  })

  test("tsx parses components", async () => {
    expect(summary(await defs("a.tsx", "export function App() { return <div>{render()}</div> }"))).toEqual(["function App"])
  })
})

test("javascript classes and require", async () => {
  const result = await defs("a.js", `const fs = require("fs")\nclass A extends B { go() { fs.read() } }`)
  expect(summary(result)).toEqual(["class A", "method A.go"])
  expect(result.imports).toEqual(["fs"])
  expect(result.refs.find((ref) => ref.kind === "inherits")?.name).toBe("B")
})

test("python methods and imports", async () => {
  const result = await defs(
    "a.py",
    `from .models import User\nimport os.path\nclass Repo(Base):\n    def get(self):\n        return load(self)\n\ndef load(x):\n    return x.fetch()\n`,
  )
  expect(summary(result)).toEqual(["class Repo", "method Repo.get", "function load"])
  expect(calls(result)).toEqual(["Repo.get -> load", "load -> fetch"])
  expect(result.imports).toEqual([".models", "os.path"])
})

test("go receivers qualify methods", async () => {
  const result = await defs(
    "a.go",
    `package main\nimport "fmt"\ntype Server struct{}\ntype Handler interface{ Serve() }\nfunc (s *Server) Start() { fmt.Println(run()) }\nfunc run() int { return 1 }\n`,
  )
  expect(summary(result)).toEqual(["class Server", "interface Handler", "method Server.Start", "function run"])
  expect(result.imports).toEqual(["fmt"])
  expect(calls(result)).toEqual(["Server.Start -> Println", "Server.Start -> run"])
})

test("rust impl blocks qualify methods", async () => {
  const result = await defs(
    "a.rs",
    `use crate::db::Pool;\nstruct Cache {}\ntrait Store { fn get(&self); }\nimpl Store for Cache { fn get(&self) { helper(); } }\nfn helper() {}\n`,
  )
  expect(summary(result)).toEqual([
    "class Cache",
    "interface Store",
    "method Store.get",
    "method Cache.get",
    "function helper",
  ])
  expect(result.refs.find((ref) => ref.kind === "implements")?.name).toBe("Store")
  expect(result.imports).toEqual(["crate::db::Pool"])
})

test("java classes", async () => {
  const result = await defs(
    "A.java",
    `import com.acme.Repo;\nclass A extends B implements C { A() {} void run() { helper(); new Repo(); } }`,
  )
  expect(summary(result)).toEqual(["class A", "method A.A", "method A.run"])
  expect(calls(result)).toEqual(["A.run -> helper", "A.run -> Repo"])
  expect(result.imports).toEqual(["com.acme.Repo"])
})

test("c# classes", async () => {
  const result = await defs(
    "A.cs",
    `using System.IO;\nclass A : B { void Run() { Helper(); File.Read(); } }\ninterface I {}`,
  )
  expect(summary(result)).toEqual(["class A", "method A.Run", "interface I"])
  expect(calls(result)).toEqual(["A.Run -> Helper", "A.Run -> Read"])
})

test("recognises test files", () => {
  expect(isTestPath("src/a.test.ts")).toBe(true)
  expect(isTestPath("pkg/server_test.go")).toBe(true)
  expect(isTestPath("tests/test_api.py")).toBe(true)
  expect(isTestPath("src/AppTests.cs")).toBe(true)
  expect(isTestPath("src/contest.ts")).toBe(false)
})
