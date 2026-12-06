/**
 * Rewrites the product name in UI string files. Idempotent: run it again after every upstream merge.
 *   bun run krnl:rebrand
 * Only "OpenCode" as a whole, case-sensitive word inside string literals changes; keys, URLs and
 * lowercase identifiers such as `opencode.json` stay as they are.
 */
export const KRNL_STRING_GLOBS = ["packages/app/src/runtime/i18n/*.ts", "packages/gui-plugins/src/*/i18n/*.ts"]

const literal = /(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g

export function rebrandText(source: string): string {
  return source.replace(literal, (match, quote: string, body: string) => {
    const next = body.replace(/\bOpenCode\b/g, "Krnl")

    return next === body ? match : `${quote}${next}${quote}`
  })
}

export async function rebrandFiles(root = process.cwd()) {
  const changed: string[] = []

  for (const pattern of KRNL_STRING_GLOBS) {
    for await (const file of new Bun.Glob(pattern).scan({ cwd: root, absolute: true })) {
      const before = await Bun.file(file).text()
      const after = rebrandText(before)

      if (after === before) continue
      await Bun.write(file, after)
      changed.push(file)
    }
  }

  return changed
}

if (import.meta.main) {
  const changed = await rebrandFiles()
  console.log(`krnl:rebrand updated ${changed.length} file(s)`)
}
