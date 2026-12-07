export * as PreviewDetect from "./detect.js"

import type { ConfigPreview } from "@krnl/schema/config/preview"
import { FSUtil } from "@krnl/util/fs-util"
import { Effect } from "effect"
import path from "path"
import { CheckDetect } from "../checks/detect.js"

/** Default ports by the tool a dev script starts; the first match wins, so `remix vite` reads as vite. */
const PORTS: readonly (readonly [RegExp, number])[] = [
  [/\b(vite|svelte-kit)\b/, 5173],
  [/\bnext\b/, 3000],
  [/\bnuxt\b/, 3000],
  [/\bastro\b/, 4321],
  [/\bng\s+serve\b/, 4200],
  [/\breact-scripts\b/, 3000],
  [/\bwebpack\s+serve\b/, 8080],
]

const FALLBACK_PORT = 3000

/** The project's dev server from package.json: its `dev` script, else `start`; undefined when it has neither. */
export const detect = Effect.fn("PreviewDetect.detect")(function* (directory: string) {
  const fs = yield* FSUtil.Service
  const text = yield* fs.readFileStringSafe(path.join(directory, "package.json")).pipe(Effect.orElseSucceed(() => undefined))

  if (text === undefined) return undefined
  const scripts = scriptsOf(text)
  const name = ["dev", "start"].find((key) => scripts.has(key))
  const script = name === undefined ? undefined : scripts.get(name)

  if (name === undefined || script === undefined) return undefined
  const port = portOf(script)

  return {
    name: "dev",
    command: `${yield* CheckDetect.scriptRunner(directory)} ${name}`,
    port,
    url: `http://localhost:${port}`,
  } satisfies ConfigPreview.Server
})

export function portOf(script: string) {
  const explicit = /(?:--port[=\s]+|-p\s+)(\d{2,5})\b/.exec(script)?.[1]

  if (explicit) return Number(explicit)

  return PORTS.find(([pattern]) => pattern.test(script))?.[1] ?? FALLBACK_PORT
}

/** Script names and texts from package.json; none when it is not valid JSON. */
function scriptsOf(text: string): ReadonlyMap<string, string> {
  try {
    const parsed: unknown = JSON.parse(text)

    if (!(parsed instanceof Object) || !("scripts" in parsed) || !(parsed.scripts instanceof Object)) return new Map()

    return new Map(Object.entries(parsed.scripts).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : [])))
  } catch {
    return new Map()
  }
}
