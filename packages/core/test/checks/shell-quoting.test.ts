import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { CheckRun } from "@krnl/core/checks/run"
import { AppNodeBuilder } from "@krnl/core/effect/app-node-builder"
import { ShellSelect } from "@krnl/core/shell/select"
import { LayerNode } from "@krnl/util/effect/layer-node"
import { AppProcess } from "@krnl/util/process"

// Real filenames from Next.js route groups, Remix params, and names that try to run commands.
const TRICKY = [
  "app/(marketing)/page.tsx",
  "app/routes/$id.tsx",
  "src/a;echo INJECTED;.ts",
  "src/b$(echo SUB).ts",
  "it's.ts",
  "a b.ts",
]

const root = process.env.SystemRoot ?? "C:\\Windows"
const shells = (
  process.platform === "win32"
    ? [
        `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
        process.env.ComSpec ?? `${root}\\System32\\cmd.exe`,
        "C:\\Program Files\\Git\\bin\\bash.exe",
      ]
    : ["/bin/bash", "/bin/sh"]
).filter((shell) => existsSync(shell))

let dir: string
let script: string

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "krnl-quote-"))
  script = path.join(dir, "args.js")
  await writeFile(script, "process.stdout.write(JSON.stringify(process.argv.slice(2)))")
})

afterAll(() => rm(dir, { recursive: true, force: true }))

const runIn = (shell: string, command: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const runner = yield* CheckRun.makeRunner

      return yield* runner({ command, cwd: dir, env: new Map(), timeoutMs: 20_000 })
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          AppNodeBuilder.build(LayerNode.group([AppProcess.node]), []),
          Layer.succeed(
            ShellSelect.Service,
            ShellSelect.Service.of({
              resolve: () => Effect.succeed(shell),
              transform: () => Effect.die("unused"),
              reload: () => Effect.die("unused"),
            }),
          ),
        ),
      ),
    ),
  )

describe("paths reach the program as single, literal arguments", () => {
  for (const shell of shells)
    test(path.basename(shell), async () => {
      const quote = CheckRun.quoterFor(shell)
      const command = CheckRun.expand(`node ${quote(script)} $FILES`, new Map([["$FILES", TRICKY]]), quote)
      const outcome = await runIn(shell, command)

      expect(outcome.status).toBe("passed")
      expect(JSON.parse(outcome.output)).toEqual(TRICKY)
      expect(outcome.output).not.toContain("INJECTED\n")
    }, 30_000)
})

test("summarize keeps the end of long output, where test runners print failures", () => {
  const lines = [...Array.from({ length: 50_000 }, (_, index) => `ok ${index}`), "FAIL src/a.test.ts", "1 failed, 49999 passed"]
  const out = CheckRun.summarize(lines.join("\n"))

  expect(out).toContain("1 failed, 49999 passed")
  expect(out).toContain("FAIL src/a.test.ts")
  expect(out.startsWith("ok 0")).toBe(true)
  expect(out.length).toBeLessThanOrEqual(4_200)
})
