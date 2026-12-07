import { afterEach, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { CheckDetect } from "@krnl/core/checks/detect"
import { AppNodeBuilder } from "@krnl/core/effect/app-node-builder"
import { FSUtil } from "@krnl/util/fs-util"
import { LayerNode } from "@krnl/util/effect/layer-node"

const dirs: string[] = []

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const project = async (files: Record<string, string>) => {
  const dir = await mkdtemp(path.join(tmpdir(), "krnl-detect-"))

  dirs.push(dir)
  await Promise.all(Object.entries(files).map(([name, text]) => writeFile(path.join(dir, name), text)))

  return dir
}

const detect = (dir: string) =>
  Effect.runPromise(
    CheckDetect.detect(dir).pipe(Effect.provide(AppNodeBuilder.build(LayerNode.group([FSUtil.node]), []))),
  )

describe("CheckDetect", () => {
  test("package.json scripts with the lockfile's runner", async () => {
    const dir = await project({
      "package.json": JSON.stringify({ scripts: { lint: "oxlint", typecheck: "tsc -b", test: "bun test" } }),
      "bun.lock": "",
    })

    expect(await detect(dir)).toEqual({ lint: "bun run lint", typecheck: "bun run typecheck", test: "bun run test" })
  })

  test("npm by default, type-check alias, missing scripts stay unset", async () => {
    const dir = await project({ "package.json": JSON.stringify({ scripts: { "type-check": "tsc" } }) })

    expect(await detect(dir)).toEqual({ typecheck: "npm run type-check" })
  })

  test("pnpm and yarn runners", async () => {
    const pnpm = await project({ "package.json": JSON.stringify({ scripts: { lint: "x" } }), "pnpm-lock.yaml": "" })
    const yarn = await project({ "package.json": JSON.stringify({ scripts: { lint: "x" } }), "yarn.lock": "" })

    expect(await detect(pnpm)).toEqual({ lint: "pnpm run lint" })
    expect(await detect(yarn)).toEqual({ lint: "yarn lint" })
  })

  test("pyproject tools", async () => {
    const dir = await project({ "pyproject.toml": "[tool.ruff]\n[tool.mypy]\n[tool.pytest.ini_options]\n" })

    expect(await detect(dir)).toEqual({ lint: "ruff check $FILES", typecheck: "mypy .", test: "pytest $TESTS" })
  })

  test("pyright when mypy is absent", async () => {
    expect(await detect(await project({ "pyproject.toml": "[tool.pyright]\n" }))).toEqual({ typecheck: "pyright" })
  })

  test("cargo and go", async () => {
    expect(await detect(await project({ "Cargo.toml": "[package]\n" }))).toEqual({
      lint: "cargo clippy --quiet",
      typecheck: "cargo check --quiet",
      test: "cargo test --quiet",
    })
    expect(await detect(await project({ "go.mod": "module x\n" }))).toEqual({
      lint: "go vet ./...",
      typecheck: "go build ./...",
      test: "go test ./...",
    })
  })

  test("nothing to detect", async () => {
    expect(await detect(await project({}))).toEqual({})
  })
})
