/**
 * Fails when an upstream merge brings back OpenCode branding or services Krnl removed.
 *   bun test script/krnl
 */
import { expect, test } from "bun:test"
import path from "path"

const root = path.join(import.meta.dir, "..", "..")
const read = (file: string) => Bun.file(path.join(root, file)).text()

async function scan(patterns: string[], skip: (file: string) => boolean = () => false) {
  const files: string[] = []

  for (const pattern of patterns)
    for await (const file of new Bun.Glob(pattern).scan({ cwd: root }))
      if (!file.includes("node_modules") && !skip(file)) files.push(file)

  return files
}

const testOrLab = (file: string) => /\.(test|lab|spec|fixture)\.tsx?$/.test(file) || file.includes(`${path.sep}lab${path.sep}`)

test("updater plugin is not registered", async () => {
  for (const file of ["packages/gui-plugins/src/main.ts", "packages/gui-plugins/src/renderer.ts"])
    expect(await read(file)).not.toContain(`from "./updater"`)
})

test("OpenCode's hosted provider is not registered", async () => {
  expect(await read("packages/core/src/plugin/provider.ts")).not.toMatch(/^\s*OpencodePlugin,$/m)
})

test("installers publish no update feed and use Krnl names", async () => {
  const config = await read("packages/desktop/electron-builder.config.ts")
  expect(config).not.toContain("opencode.ai/update")
  expect(config).not.toMatch(/productName: "OpenCode/)
  expect(config).not.toContain(`schemes: ["opencode"]`)
})

test("no telemetry is configured", async () => {
  const files = await scan([".github/**/*", "packages/desktop/script/**/*", "**/.env*"])
  const offenders: string[] = []

  for (const file of files) {
    const text = await read(file).catch(() => "")
    if (/VITE_SENTRY_DSN\s*[:=]|OTEL_EXPORTER_OTLP_ENDPOINT\s*[:=]/.test(text)) offenders.push(file)
  }

  expect(offenders).toEqual([])
})

test("no hard-coded OpenCode wording in UI source", async () => {
  const files = await scan(
    ["packages/app/src/**/*.tsx", "packages/ui/src/**/*.tsx", "packages/gui-plugins/src/**/*.tsx", "packages/desktop/src/**/*.tsx"],
    testOrLab,
  )
  const offenders: string[] = []

  for (const file of files) {
    const code = (await read(file))
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1")
    // JSX text or string literals that show the product name.
    if (/>[^<{]*\bOpenCode\b[^<]*</.test(code) || /(["'`])[^"'`\n]*\bOpenCode\b[^"'`\n]*\1/.test(code)) offenders.push(file)
  }

  expect(offenders).toEqual([])
})

test("the client finds the server's registration in the Krnl state folder", async () => {
  const { fallback } = await import("../../packages/client/src/service-probe.ts")
  const { Global } = await import("../../packages/util/src/global.ts")
  const { Brand } = await import("../../packages/util/src/brand.ts")
  const saved = process.env.XDG_STATE_HOME
  delete process.env.XDG_STATE_HOME
  try {
    expect(path.basename(path.dirname(fallback()))).toBe(Brand.slug)
    expect(path.dirname(fallback())).toBe(Global.Path.state)
  } finally {
    if (saved !== undefined) process.env.XDG_STATE_HOME = saved
  }
})

test("no hard-coded opencode state, data or cache folder in runtime source", async () => {
  const files = await scan(
    ["packages/client/src/**/*.ts", "packages/desktop/src/**/*.ts", "packages/cli/src/**/*.ts"],
    (file) => /\.(test|spec)\.ts$/.test(file),
  )
  const offenders: string[] = []
  for (const file of files) {
    const code = await read(file)
    if (/["']\.local["'],\s*["'](state|share)["']\)?,\s*["']opencode["']/.test(code) || /\.local["'], ["']state["']\),\s*\n?\s*["']opencode["']/.test(code))
      offenders.push(file)
  }
  expect(offenders).toEqual([])
})
