#!/usr/bin/env bun
// Fails when a GUI package file this branch adds or edits has any oxlint problem, including warn-level rules (anti-slop):
// a change that touches a file leaves the whole file clean. Untouched files and other packages are not checked.
// Usage: bun script/lint-changed.ts [base-ref] [--committed]
//   (default base: merge base with upstream/dev, origin/dev, or dev)
// --committed (the pre-push hook): only files changed in commits since the base, so uncommitted or untracked work in
// progress doesn't block a push it isn't part of, and a clone without a dev ref skips the check instead of failing.
import { $ } from "bun"

type Diagnostic = {
  message: string
  code: string
  filename: string
  labels: { span: { line: number; column: number } }[]
}

const committed = process.argv.includes("--committed")
const base = await resolveBase(process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? process.env.LINT_BASE)
// -M100% reports only exact moves as renames, so a moved file is linted only once its content changes.
const tracked = (
  await $`git diff --name-only -M100% --diff-filter=ACM ${base} ${committed ? ["HEAD"] : []}`.text()
).split("\n")
const untracked = committed ? [] : (await $`git ls-files --others --exclude-standard`.text()).split("\n")
// The packages .oxlintrc.json applies the anti-slop rules to.
const packages = [
  "packages/app/",
  "packages/desktop/",
  "packages/gui-plugins/",
  "packages/plugin/src/gui/",
  "packages/ui/",
  "packages/session-ui/",
]
// oxlint skips declaration files and prints a non-JSON message when given only those.
const candidates = [...new Set([...tracked, ...untracked])].filter(
  (file) =>
    /\.(ts|tsx)$/.test(file) &&
    !file.endsWith(".d.ts") &&
    packages.some((prefix) => file.startsWith(prefix)) &&
    Bun.file(file).size > 0,
)
const origins = await originalPaths(base)
const files = (
  await Promise.all(
    candidates.map(async (file) => ((await onlyRebranded(base, origins.get(file) ?? file, file)) ? [] : [file])),
  )
).flat()

if (files.length === 0) {
  console.log(`lint:changed: no changed TypeScript files since ${base.slice(0, 10)}`)
  process.exit(0)
}

// In chunks: a renamed package lists hundreds of files, more than one Windows command line holds.
const chunks = Array.from({ length: Math.ceil(files.length / 100) }, (_, index) =>
  files.slice(index * 100, index * 100 + 100),
)
const report: { diagnostics: Diagnostic[] } = { diagnostics: [] }

for (const chunk of chunks) {
  const output = JSON.parse(await $`bunx oxlint --format json ${chunk}`.nothrow().quiet().text()) as {
    diagnostics: Diagnostic[]
  }
  report.diagnostics.push(...output.diagnostics)
}

report.diagnostics.forEach((diagnostic) => {
  const span = diagnostic.labels[0]?.span
  console.log(`${diagnostic.filename}:${span?.line}:${span?.column}  ${diagnostic.code}  ${diagnostic.message}`)
})
const dirty = new Set(report.diagnostics.map((diagnostic) => diagnostic.filename))
console.log(
  `lint:changed: ${report.diagnostics.length} problem(s) in ${dirty.size} of ${files.length} changed files since ${base.slice(0, 10)}`,
)
process.exit(report.diagnostics.length > 0 ? 1 : 0)

// The OpenCode → Krnl rename touched upstream files without changing what they do. A file whose only change since the
// base is that rename is not this branch's work, so it is not linted; any other edit to it is.
function rebrand(text: string) {
  return text
    .replace(/github\.com\/(?:anomalyco|sst)\/opencode\b/g, "github.com/Saurabh7Goku/Krnl-Coding")
    .replace(/https?:\/\/(?:[a-z0-9-]+\.)*opencode\.ai/g, "https://krnl-code.vercel.app")
    .replace(/\b(?:[a-z0-9-]+\.)*opencode\.ai\b/g, "krnl-code.vercel.app")
    .replace(/OPENCODE/g, "KRNL")
    .replace(/Open[Cc]ode/g, "Krnl")
    .replace(/openCode/g, "krnl")
    .replace(/opencode/gi, "krnl")
}

async function onlyRebranded(base: string, original: string, file: string) {
  const before = await $`git show ${base}:${original}`.nothrow().quiet()

  if (before.exitCode !== 0) return false
  const text = before.text()

  // git show gives LF; a Windows checkout may hold CRLF.
  const lf = (value: string) => value.replaceAll("\r\n", "\n")

  return /opencode/i.test(text) && lf(rebrand(text)) === lf(await Bun.file(file).text())
}

/** New path → path at the base, for files the rename moved. */
async function originalPaths(base: string) {
  const lines = (await $`git diff --name-status -M50% --diff-filter=R ${base} HEAD`.text()).split("\n")

  return new Map(
    lines.flatMap((line) => {
      const [, from, to] = line.split("\t")

      return from && to ? [[to, from] as const] : []
    }),
  )
}

async function resolveBase(explicit: string | undefined) {
  if (explicit) return (await $`git rev-parse ${explicit}`.text()).trim()
  // Krnl: the fork is re-rooted, so compare against its own pushed main first; Krnl refs share no history.
  const refs = ["origin/main", "upstream/dev", "origin/dev", "dev"]
  const found = await Promise.all(
    refs.map(async (ref) => (await $`git rev-parse --verify --quiet ${ref}`.nothrow().quiet()).exitCode === 0),
  )
  const ref = refs.find((_, index) => found[index])
  if (!ref && committed) {
    console.warn("lint:changed: no origin/main, upstream/dev, origin/dev or dev ref found; skipping")
    process.exit(0)
  }
  if (!ref) throw new Error("lint:changed: no v2 ref found; pass a base ref")
  return (await $`git merge-base HEAD ${ref}`.text()).trim()
}
