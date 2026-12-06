import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { createDecoder, encodeMessage } from "../src/framing.js"
import { createManager, markupText, type LspManager } from "../src/manager.js"
import { languageId, resolveServers, serverFor } from "../src/servers.js"
import { fromUri, pathKey, toUri } from "../src/uri.js"
import { findBinary, resolveCommand } from "../src/which.js"

describe("framing", () => {
  test("round trips messages split at any byte, including multi-byte UTF-8", () => {
    const messages = [{ a: 1 }, { text: "héllo — 世界" }, { list: [1, 2, 3] }]
    const bytes = Buffer.concat(messages.map((message) => Buffer.from(encodeMessage(message))))
    const out: unknown[] = []
    const decode = createDecoder((message) => out.push(message))

    for (let i = 0; i < bytes.length; i += 7) decode(bytes.subarray(i, i + 7))
    expect(out).toEqual(messages)
  })

  test("skips a frame with no Content-Length and keeps going", () => {
    const out: unknown[] = []
    const errors: Error[] = []
    const decode = createDecoder((message) => out.push(message), (error) => errors.push(error))
    decode(new TextEncoder().encode("X-Junk: 1\r\n\r\n"))
    decode(encodeMessage({ ok: true }))
    expect(out).toEqual([{ ok: true }])
    expect(errors).toHaveLength(1)
  })
})

describe("uri", () => {
  test("windows paths with spaces and drive letters", () => {
    const uri = toUri("C:\\My Code\\a#b.ts", true)
    expect(uri).toBe("file:///c:/My%20Code/a%23b.ts")
    expect(fromUri(uri, true)).toBe("C:\\My Code\\a#b.ts")
    expect(fromUri("file:///c%3A/x/y.ts", true)).toBe("C:\\x\\y.ts")
    expect(pathKey("C:\\A\\b.ts", true)).toBe(pathKey("c:\\a\\B.TS", true))
  })

  test("posix paths", () => {
    expect(toUri("/tmp/a b.ts", false)).toBe("file:///tmp/a%20b.ts")
    expect(fromUri("file:///tmp/a%20b.ts", false)).toBe("/tmp/a b.ts")
  })
})

describe("servers", () => {
  test("built-ins, config overrides, disabling and custom servers", () => {
    expect(resolveServers(false).every((server) => server.disabled)).toBe(true)
    const servers = resolveServers({
      python: { disabled: true },
      go: { command: ["my-gopls"] },
      lua: { command: ["lua-language-server"], extensions: [".lua"] },
    })
    expect(servers.find((server) => server.def.id === "python")?.disabled).toBe(true)
    expect(servers.find((server) => server.def.id === "go")?.def.command).toEqual(["my-gopls"])
    expect(serverFor(servers, "x/y.lua")?.def.id).toBe("lua")
    expect(serverFor(servers, "x/y.py")).toBeUndefined()
    expect(serverFor(servers, "X/Y.TSX")?.def.id).toBe("typescript")
    expect(languageId("a.tsx")).toBe("typescriptreact")
    expect(languageId("Makefile")).toBe("plaintext")
  })
})

describe("which", () => {
  test("finds .cmd shims on windows and wraps them in cmd /c", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "krnl-lsp-which-"))
    mkdirSync(path.join(root, "node_modules", ".bin"), { recursive: true })
    writeFileSync(path.join(root, "node_modules", ".bin", "tool.cmd"), "@echo off")
    writeFileSync(path.join(root, "node_modules", ".bin", "tool"), "#!/bin/sh")
    const env = { PATH: "", PATHEXT: ".EXE;.CMD", ComSpec: "cmd.exe" }
    expect(findBinary("tool", { root, env, windows: true })).toBe(path.win32.join(root, "node_modules", ".bin", "tool.cmd"))
    const resolved = resolveCommand(["tool", "--stdio"], { root, env, windows: true })
    expect(resolved?.file).toBe("cmd.exe")
    expect(resolved?.args.slice(0, 3)).toEqual(["/d", "/s", "/c"])
    expect(resolved?.args[3]).toContain('"--stdio"')
    expect(resolveCommand(["nope-not-here"], { root, env, windows: true })).toBeUndefined()
  })
})

test("markupText flattens the LSP documentation shapes", () => {
  expect(markupText("plain")).toBe("plain")
  expect(markupText({ kind: "markdown", value: "**b**" })).toBe("**b**")
  expect(markupText([{ language: "ts", value: "x" }, "y"])).toBe("```ts\nx\n```\n\ny")
})

describe("manager against a fake server", () => {
  const fake = path.join(import.meta.dir, "fake-server.ts")
  let manager: LspManager | undefined

  afterEach(async () => {
    await manager?.shutdown()
    manager = undefined
  })

  const setup = (extra: object = {}) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "krnl-lsp-"))
    writeFileSync(path.join(root, "a.fake"), "one\nBAD two\nthree alpha\n")
    manager = createManager({
      root,
      config: { fake: { command: [process.execPath, fake], extensions: [".fake"] } },
      resolve: (command) => ({ file: command[0], args: [...command.slice(1)], windowsVerbatimArguments: false }),
      ...extra,
    })

    return { root, manager }
  }

  test("starts on demand and answers completion, hover, definition, references, diagnostics", async () => {
    const { manager } = setup()
    expect(manager.status().find((server) => server.id === "fake")?.state).toBe("idle")
    const items = await manager.completion("a.fake", { line: 0, character: 1 })
    expect(items.map((item) => item.label)).toEqual(["alpha", "beta"])
    expect(items[0]?.documentation).toBe("**doc**")
    expect(manager.status().find((server) => server.id === "fake")?.state).toBe("running")
    expect((await manager.hover("a.fake", { line: 2, character: 7 }))?.contents).toContain("const alpha")
    const [definition] = await manager.definition("a.fake", { line: 2, character: 7 })
    expect(definition?.line).toBe(2)
    expect(definition?.path.toLowerCase()).toContain("a.fake")
    expect(await manager.references("a.fake", { line: 2, character: 7 })).toHaveLength(1)
    const diagnostics = await manager.diagnostics("a.fake")
    expect(diagnostics).toEqual([expect.objectContaining({ line: 1, severity: "error", message: "bad line" })])
    // Editor text replaces disk text.
    await manager.sync("a.fake", "fine\nfine\n")
    expect(await manager.diagnostics("a.fake", { text: "fine\nfine\n" })).toEqual([])
  })

  test("a crash is reported as failed with the server's own reason", async () => {
    const { manager } = setup()
    await manager.sync("a.fake", "ok")
    await manager.sync("a.fake", "CRASH").catch(() => {})
    await Bun.sleep(300)
    const status = manager.status().find((server) => server.id === "fake")
    expect(status?.state).toBe("failed")
    expect(status?.reason).toContain("asked to crash")
  })

  test("files no server handles get empty answers, and missing binaries say how to install", async () => {
    const { manager } = setup({ resolve: () => undefined })
    expect(await manager.completion("readme.md", { line: 0, character: 0 })).toEqual([])
    const typescript = manager.status().find((server) => server.id === "typescript")
    expect(typescript?.state).toBe("missing")
    expect(typescript?.reason).toContain("npm i -g typescript-language-server")
  })
})
