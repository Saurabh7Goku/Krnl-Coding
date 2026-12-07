import { expect, test } from "bun:test"
import path from "path"
import { KRNL_STRING_GLOBS, rebrandText } from "./rebrand-strings"

const root = path.join(import.meta.dir, "..", "..")

test("rewrites the product name in values only", () => {
  expect(rebrandText(`"dialog.provider.description": "Connect services so Krnl can use them.",`)).toBe(
    `"dialog.provider.description": "Connect services so Krnl can use them.",`,
  )
  expect(rebrandText(`"provider.connect.krnl.name": "Krnl",`)).toBe(`"provider.connect.krnl.name": "Krnl",`)
})

test("keeps URLs and lowercase identifiers", () => {
  const source = `"x": "See https://krnl-code.vercel.app/docs and krnl.json",`
  expect(rebrandText(source)).toBe(source)
})

test("is idempotent", () => {
  const once = rebrandText(`"a": "Krnl's agent",`)
  expect(once).toBe(`"a": "Krnl's agent",`)
  expect(rebrandText(once)).toBe(once)
})

test("every locale is rebranded", async () => {
  const offenders: string[] = []

  for (const pattern of KRNL_STRING_GLOBS)
    for await (const file of new Bun.Glob(pattern).scan({ cwd: root, absolute: true }))
      if (/\bKrnl\b/.test(await Bun.file(file).text())) offenders.push(path.relative(root, file))

  expect(offenders).toEqual([])
})
