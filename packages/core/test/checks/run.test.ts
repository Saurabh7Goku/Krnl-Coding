import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { CheckRun } from "@krnl/core/checks/run"
import { AppNodeBuilder } from "@krnl/core/effect/app-node-builder"
import { ShellSelect } from "@krnl/core/shell/select"
import { LayerNode } from "@krnl/util/effect/layer-node"
import { AppProcess } from "@krnl/util/process"
import { testEffect } from "../lib/effect"

// PowerShell reads Node's \"-escaped arguments correctly; cmd.exe does not (a limitation shared with the shell tool).
const shell =
  process.platform === "win32"
    ? `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
    : "sh"

const shellLayer = Layer.succeed(
  ShellSelect.Service,
  ShellSelect.Service.of({
    resolve: () => Effect.succeed(shell),
    transform: () => Effect.die("unused shell.transform"),
    reload: () => Effect.die("unused shell.reload"),
  }),
)

const it = testEffect(Layer.mergeAll(AppNodeBuilder.build(LayerNode.group([AppProcess.node]), []), shellLayer))

describe("CheckRun", () => {
  test("shellArgv matches the shell tool for each shell", () => {
    // PowerShell gets a trailer that exits with the program's own code instead of a generic 1.
    const ps = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"]
    const windows = CheckRun.shellArgv("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "x")

    expect(windows.slice(0, 4)).toEqual(ps)
    expect(windows[4]?.startsWith("x\n")).toBe(true)
    expect(windows[4]).toContain("exit $LASTEXITCODE")
    expect(CheckRun.shellArgv("C:\\Program Files\\PowerShell\\7\\pwsh.exe", "x").slice(0, 4)).toEqual(ps)
    expect(CheckRun.shellArgv("C:\\Windows\\System32\\cmd.exe", "x")).toEqual(["/c", "x"])
    expect(CheckRun.shellArgv("C:\\Program Files\\Git\\bin\\bash.exe", "x")).toEqual(["-c", "x"])
  })

  test("expand quotes paths with spaces", () => {
    const tokens = new Map([["$FILES", ["src/a.ts", "C:\\Users\\Jane Doe\\a b.ts"]]])

    expect(CheckRun.expand("eslint $FILES", tokens)).toBe('eslint src/a.ts "C:\\Users\\Jane Doe\\a b.ts"')
    expect(CheckRun.expand("eslint .", tokens)).toBe("eslint .")
  })

  test("summarize strips color, dedupes and caps", () => {
    const noisy = ["\u001b[31merror\u001b[0m a", "error a", ...Array.from({ length: 100 }, (_, i) => `line ${i}`)].join("\n")
    const out = CheckRun.summarize(noisy)

    expect(out.startsWith("error a\nline 0")).toBe(true)
    expect(out.split("\n").length).toBeLessThanOrEqual(61)
    expect(out).toContain("more lines)")
    expect(CheckRun.summarize("x".repeat(50_000)).length).toBeLessThanOrEqual(4_100)
  })

  const run = (command: string, timeoutMs = 20_000) =>
    Effect.gen(function* () {
      const runner = yield* CheckRun.makeRunner

      return yield* runner({ command, cwd: process.cwd(), env: new Map(), timeoutMs })
    })

  it.live("classifies exit codes from a real shell", () =>
    Effect.gen(function* () {
      expect((yield* run(`node -e "process.exit(2)"`)).status).toBe("blocked")
      const ok = yield* run(`node -e "console.log('ok')"`)

      expect(ok.status).toBe("passed")
      expect(ok.output.trim()).toBe("ok")
      expect(["failed", "unavailable"]).toContain((yield* run("krnl-no-such-binary-xyz")).status)
    }),
  )

  it.live("a command past its timeout is unavailable", () =>
    Effect.gen(function* () {
      expect((yield* run(`node -e "setTimeout(()=>{},5000)"`, 200)).status).toBe("unavailable")
    }),
  )
})
