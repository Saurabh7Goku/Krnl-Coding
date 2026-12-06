import { expect, test } from "bun:test"
import path from "path"
import { KRNL_STRING_GLOBS, rebrandText } from "./rebrand-strings"

const root = path.join(import.meta.dir, "..", "..")

test("rewrites the product name in values only", () => {
  expect(rebrandText(`"dialog.provider.description": "Connect services so OpenCode can use them.",`)).toBe(
    `"dialog.provider.description": "Connect services so Krnl can use them.",`,
  )
  expect(rebrandText(`"provider.connect.opencode.name": "OpenCode",`)).toBe(`"provider.connect.opencode.name": "Krnl",`)
})

test("keeps URLs and lowercase identifiers", () => {
  const source = `"x": "See https://opencode.ai/docs and opencode.json",`
  expect(rebrandText(source)).toBe(source)
})

test("is idempotent", () => {
  const once = rebrandText(`"a": "OpenCode's agent",`)
  expect(once).toBe(`"a": "Krnl's agent",`)
  expect(rebrandText(once)).toBe(once)
})

test("every locale is rebranded", async () => {
  const offenders: string[] = []

  for (const pattern of KRNL_STRING_GLOBS)
    for await (const file of new Bun.Glob(pattern).scan({ cwd: root, absolute: true }))
      if (/\bOpenCode\b/.test(await Bun.file(file).text())) offenders.push(path.relative(root, file))

  expect(offenders).toEqual([])
})
