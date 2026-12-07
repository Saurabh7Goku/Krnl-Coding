import { afterEach, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { AppNodeBuilder } from "@krnl/core/effect/app-node-builder"
import { PreviewDetect } from "@krnl/core/preview/detect"
import { FSUtil } from "@krnl/util/fs-util"
import { LayerNode } from "@krnl/util/effect/layer-node"

const dirs: string[] = []

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const project = async (files: Record<string, string>) => {
  const dir = await mkdtemp(path.join(tmpdir(), "krnl-preview-"))

  dirs.push(dir)
  await Promise.all(Object.entries(files).map(([name, text]) => writeFile(path.join(dir, name), text)))

  return dir
}

const detect = async (files: Record<string, string>) =>
  Effect.runPromise(
    PreviewDetect.detect(await project(files)).pipe(
      Effect.provide(AppNodeBuilder.build(LayerNode.group([FSUtil.node]), [])),
    ),
  )

const scripts = (value: Record<string, string>) => JSON.stringify({ scripts: value })

describe("PreviewDetect", () => {
  test("vite with bun", async () => {
    expect(await detect({ "package.json": scripts({ dev: "vite" }), "bun.lock": "" })).toEqual({
      name: "dev",
      command: "bun run dev",
      port: 5173,
      url: "http://localhost:5173",
    })
  })

  test("framework default ports", async () => {
    expect((await detect({ "package.json": scripts({ dev: "next dev" }) }))?.port).toBe(3000)
    expect((await detect({ "package.json": scripts({ dev: "astro dev" }) }))?.port).toBe(4321)
    expect((await detect({ "package.json": scripts({ dev: "nuxt dev" }) }))?.port).toBe(3000)
    expect((await detect({ "package.json": scripts({ dev: "webpack serve" }) }))?.port).toBe(8080)
  })

  test("an explicit port wins", async () => {
    expect((await detect({ "package.json": scripts({ dev: "vite --port 8000" }) }))?.port).toBe(8000)
    expect((await detect({ "package.json": scripts({ dev: "next dev -p 4000" }) }))?.port).toBe(4000)
  })

  test("falls back to the start script", async () => {
    expect(await detect({ "package.json": scripts({ start: "ng serve" }) })).toMatchObject({
      command: "npm run start",
      port: 4200,
    })
  })

  test("nothing to run", async () => {
    expect(await detect({ "package.json": scripts({ build: "tsc" }) })).toBeUndefined()
    expect(await detect({ "package.json": "{}" })).toBeUndefined()
    expect(await detect({ "README.md": "hi" })).toBeUndefined()
  })
})
