/** Pure editor rules: no DOM, no CodeMirror, no server. Everything here is unit tested. */

/** Files above this open read-only with no language features: the editor stays fast. */
export const LARGE_FILE_BYTES = 2 * 1024 * 1024

export type LanguageKey =
  | "typescript"
  | "tsx"
  | "javascript"
  | "jsx"
  | "python"
  | "rust"
  | "go"
  | "java"
  | "json"
  | "css"
  | "html"
  | "markdown"
  | "yaml"
  | "plain"

const BY_EXTENSION = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  py: "python",
  pyi: "python",
  rs: "rust",
  go: "go",
  java: "java",
  json: "json",
  jsonc: "json",
  css: "css",
  scss: "css",
  html: "html",
  htm: "html",
  vue: "html",
  svelte: "html",
  md: "markdown",
  mdx: "markdown",
  yml: "yaml",
  yaml: "yaml",
} as const satisfies { [ext: string]: LanguageKey }

export const LANGUAGE_NAMES = {
  typescript: "TypeScript",
  tsx: "TypeScript JSX",
  javascript: "JavaScript",
  jsx: "JavaScript JSX",
  python: "Python",
  rust: "Rust",
  go: "Go",
  java: "Java",
  json: "JSON",
  css: "CSS",
  html: "HTML",
  markdown: "Markdown",
  yaml: "YAML",
  plain: "Plain text",
} as const satisfies { [K in LanguageKey]: string }

const extensionOf = (path: string) => {
  const name = path.split(/[\\/]/).at(-1) ?? path
  const dot = name.lastIndexOf(".")

  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ""
}

const isKnown = (ext: string): ext is keyof typeof BY_EXTENSION => Object.hasOwn(BY_EXTENSION, ext)

export function languageFor(path: string): LanguageKey {
  const ext = extensionOf(path)

  return isKnown(ext) ? BY_EXTENSION[ext] : "plain"
}

/** The file's own line break, so saving never rewrites a CRLF file as LF or the reverse. */
export function lineBreakOf(text: string): "\r\n" | "\n" {
  const crlf = text.split("\r\n").length - 1
  const lf = text.split("\n").length - 1 - crlf

  return crlf > lf ? "\r\n" : "\n"
}

export type Decoded = { kind: "text"; text: string } | { kind: "binary" }

/** Bytes to text, or "binary" when they are not UTF-8 or contain NUL bytes. */
export function decodeFile(bytes: Uint8Array): Decoded {
  if (bytes.subarray(0, 8000).includes(0)) return { kind: "binary" }

  try {
    return { kind: "text", text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) }
  } catch {
    return { kind: "binary" }
  }
}

/**
 * What to do when the file on disk no longer matches what the tab was loaded from.
 * - same: nothing changed on disk
 * - reload: the user has no unsaved edits, so take the disk version in place
 * - conflict: both changed; the user must choose (or review the diff)
 * - converged: both changed to the same text; just adopt it as the new base
 */
export function diskChange(tab: { base: string; text: string }, disk: string): "same" | "reload" | "conflict" | "converged" {
  if (disk === tab.base) return "same"

  if (disk === tab.text) return "converged"

  return tab.text === tab.base ? "reload" : "conflict"
}

/** Forward-slash path relative to the project, or the input when it is outside. */
export function relativePath(root: string, file: string): string {
  const norm = (value: string) => value.replaceAll("\\", "/").replace(/\/+$/, "")
  const base = norm(root)
  const target = norm(file)
  const lower = (value: string) => value.toLowerCase()

  if (lower(target).startsWith(lower(base) + "/")) return target.slice(base.length + 1)

  return target
}

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path

/** Breadcrumb segments for a relative path. */
export const crumbs = (path: string) => path.split(/[\\/]/).filter(Boolean)

/**
 * Tab labels: the file name, plus just enough parent folders to tell same-named files apart
 * (two `index.ts` tabs read `app/index.ts` and `ui/index.ts`).
 */
export function tabLabels(paths: readonly string[]): string[] {
  return paths.map((path) => {
    const parts = crumbs(path)

    for (let depth = 1; depth <= parts.length; depth++) {
      const label = parts.slice(-depth).join("/")
      const clash = paths.some((other) => other !== path && crumbs(other).slice(-depth).join("/") === label)

      if (!clash) return label
    }

    return path
  })
}

/** Multi-word queries: every word must appear; words at a segment start or in the file name count more. */
function wordsScore(words: readonly string[], hay: string): number {
  const nameStart = hay.lastIndexOf("/") + 1
  let score = 0

  for (const word of words) {
    const index = hay.indexOf(word)

    if (index < 0) return -1
    const boundary = index === 0 || "/._-".includes(hay[index - 1] ?? "")
    score += 6 + (boundary ? 4 : 0) + (hay.indexOf(word, nameStart) >= 0 ? 3 : 0)
  }

  return score - hay.length / 100
}

/** Small subsequence matcher for quick open: higher is better, -1 means no match. */
export function fuzzyScore(query: string, path: string): number {
  const needle = query.toLowerCase().replaceAll("\\", "/").replace(/\s+/g, "")
  const hay = path.toLowerCase().replaceAll("\\", "/")
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)

  if (words.length > 1) {
    const scored = wordsScore(words, hay)

    if (scored >= 0) return scored + 100
  }

  if (!needle) return 0
  let score = 0
  let at = 0
  let last = -2

  for (const char of needle) {
    const found = hay.indexOf(char, at)

    if (found < 0) return -1
    // Adjacent characters and matches right after a separator count more.
    score += found === last + 1 ? 3 : 1
    score += found === 0 || "/._-".includes(hay[found - 1] ?? "") ? 2 : 0
    last = found
    at = found + 1
  }

  // Matches inside the file name beat matches in folder names; shorter paths break ties.
  const nameStart = hay.lastIndexOf("/") + 1

  return score + (hay.indexOf(needle[0] ?? "", nameStart) >= 0 ? 5 : 0) - hay.length / 100
}
