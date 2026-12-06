import type { Grammar } from "./languages.js"

const SCRIPT_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]

const dirname = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "")

/** Joins and normalises `a/b` + `../c` without touching the disk. Returns undefined above the project root. */
export function joinPath(base: string, relative: string): string | undefined {
  const parts = base ? base.split("/") : []

  for (const part of relative.split("/")) {
    if (part === "" || part === ".") continue

    if (part === "..") {
      if (parts.length === 0) return undefined
      parts.pop()
      continue
    }

    parts.push(part)
  }

  return parts.join("/")
}

const stripExtension = (path: string) => {
  const dot = path.lastIndexOf(".")

  return dot > path.lastIndexOf("/") ? path.slice(0, dot) : path
}

/** A file's path without its extension and without a trailing `/index`, `/__init__` or `/mod`. */
const stemOf = (path: string) => stripExtension(path).replace(/\/(index|__init__|mod)$/, "")

const lastSegment = (path: string) => path.slice(path.lastIndexOf("/") + 1)

/**
 * Resolves import specifiers to project files by path, without a compiler or package manager: relative imports
 * exactly, package and module imports by matching their trailing path segments (`@scope/pkg/util/x` finds
 * `packages/pkg/src/util/x.ts`). A specifier that fits several files equally well resolves to none.
 */
export function createImportResolver(paths: readonly string[]) {
  const all = new Set(paths)
  const byStemTail = Map.groupBy(paths, (path) => lastSegment(stemOf(path)))
  const byDirectory = Map.groupBy(paths, (path) => dirname(path))
  const directoriesByTail = Map.groupBy([...byDirectory.keys()], (dir) => lastSegment(dir))

  const firstExisting = (candidates: string[]) => {
    for (const candidate of candidates) if (all.has(candidate)) return [candidate]

    return []
  }

  /** Files whose stem ends with the specifier's last segment, scored by how many earlier segments also appear. */
  const bySegments = (segments: string[]) => {
    const meaningful = segments.filter((segment) => segment && segment !== "." && !segment.startsWith("@"))
    const tail = meaningful.at(-1)

    if (!tail) return []
    const candidates = byStemTail.get(tail) ?? []

    if (candidates.length <= 1) return candidates

    let best: string[] = []
    let bestScore = -1

    for (const candidate of candidates) {
      const parts = new Set(candidate.split("/"))
      const score = meaningful.slice(0, -1).filter((segment) => parts.has(segment)).length

      if (score > bestScore) {
        best = [candidate]
        bestScore = score
      } else if (score === bestScore) best.push(candidate)
    }

    return best.length === 1 ? best : []
  }

  const script = (from: string, spec: string) => {
    if (spec.startsWith(".")) {
      const joined = joinPath(dirname(from), spec)

      if (joined === undefined) return []
      const bare = SCRIPT_EXTENSIONS.some((ext) => joined.endsWith(ext)) ? stripExtension(joined) : joined

      return firstExisting([
        joined,
        ...SCRIPT_EXTENSIONS.map((ext) => bare + ext),
        ...SCRIPT_EXTENSIONS.map((ext) => `${bare}/index${ext}`),
      ])
    }

    // Node built-ins and bare third-party packages never match project files by their single segment.
    const segments = spec.split("/")

    if (segments.length === 1 || spec.startsWith("node:")) return []

    return bySegments(segments)
  }

  const python = (from: string, spec: string) => {
    const dots = /^\.+/.exec(spec)?.[0].length ?? 0
    const rest = spec.slice(dots).split(".").filter(Boolean)

    if (dots > 0) {
      let base = dirname(from)

      for (let level = 1; level < dots; level++) base = dirname(base)
      const joined = [base, ...rest].filter(Boolean).join("/")

      return firstExisting([`${joined}.py`, `${joined}/__init__.py`])
    }

    return bySegments(rest)
  }

  const goPackage = (spec: string) => {
    const segments = spec.split("/")
    const candidates = directoriesByTail.get(segments.at(-1) ?? "") ?? []
    const matching = candidates.filter((dir) => {
      const parts = dir.split("/")

      return segments.slice(-Math.min(2, segments.length)).every((segment) => parts.includes(segment))
    })
    const chosen = matching.length === 1 ? matching : candidates.length === 1 ? candidates : []

    return chosen.flatMap((dir) => (byDirectory.get(dir) ?? []).filter((path) => path.endsWith(".go")).slice(0, 25))
  }

  const rust = (from: string, spec: string) => {
    const segments = spec.split("::").filter((segment) => !["crate", "self", "super", "{", "*"].includes(segment))

    if (!spec.includes("::")) {
      // `mod name;` declares a sibling module file.
      const dir = dirname(from)

      return firstExisting([joinPath(dir, `${spec}.rs`) ?? "", joinPath(dir, `${spec}/mod.rs`) ?? ""])
    }

    // `use a::b::Item` names a module path then an item; try the full path, then without the last segment.
    const module = bySegments(segments)

    return module.length > 0 ? module : bySegments(segments.slice(0, -1))
  }

  return (from: string, spec: string, grammar: Grammar | undefined): string[] => {
    if (!spec) return []

    if (grammar === "python") return python(from, spec)

    if (grammar === "go") return goPackage(spec)

    if (grammar === "rust") return rust(from, spec)

    if (grammar === "java") return bySegments(spec.split("."))

    // C# `using` names namespaces, which do not map to files.
    if (grammar === "c_sharp") return []

    return script(from, spec)
  }
}
