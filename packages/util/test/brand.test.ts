import { expect, test } from "bun:test"
import path from "path"
import { Brand } from "../src/brand.js"
import { Path } from "../src/global.js"

test("brand values", () => {
  expect(Brand).toEqual({
    name: "Krnl",
    slug: "krnl",
    scheme: "krnl",
    sidecar: "krnl-server",
    urls: {
      repo: "https://github.com/Saurabh7Goku/Krnl-Coding",
      issues: "https://github.com/Saurabh7Goku/Krnl-Coding/issues",
      docs: "https://github.com/Saurabh7Goku/Krnl-Coding#readme",
    },
    appId: { prod: "dev.krnl.app", beta: "dev.krnl.app.beta", dev: "dev.krnl.app.dev", local: "dev.krnl.app.local" },
  })
})

test("global data, config, cache and state live under krnl, never opencode", () => {
  for (const dir of [Path.data, Path.config, Path.cache, Path.state]) {
    expect(path.basename(dir)).toBe("krnl")
    expect(dir.toLowerCase()).not.toContain(`${path.sep}opencode`)
  }
})
