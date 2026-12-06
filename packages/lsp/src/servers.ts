import path from "node:path"

export type ServerDef = {
  id: string
  name: string
  command: readonly string[]
  extensions: readonly string[]
  /** How to get the binary, shown next to a missing server. Empty for custom servers. */
  install: string
  env?: { readonly [key: string]: string }
  initialization?: { readonly [key: string]: unknown }
}

/** The `lsp` key of OpenCode's config (`Config.LSP.Info`): `false` turns all off; entries override, disable or add. */
export type LspConfig =
  | boolean
  | {
      readonly [id: string]:
        | { readonly disabled: true }
        | {
            readonly command: readonly string[]
            readonly extensions?: readonly string[]
            readonly disabled?: boolean
            readonly env?: { readonly [key: string]: string }
            readonly initialization?: { readonly [key: string]: unknown }
          }
    }

export const BUILTIN: readonly ServerDef[] = [
  {
    id: "typescript",
    name: "TypeScript",
    command: ["typescript-language-server", "--stdio"],
    extensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"],
    install: "npm i -g typescript-language-server typescript",
  },
  {
    id: "python",
    name: "Python (Pyright)",
    command: ["pyright-langserver", "--stdio"],
    extensions: [".py", ".pyi"],
    install: "npm i -g pyright",
  },
  { id: "go", name: "Go (gopls)", command: ["gopls"], extensions: [".go"], install: "go install golang.org/x/tools/gopls@latest" },
  {
    id: "rust",
    name: "Rust (rust-analyzer)",
    command: ["rust-analyzer"],
    extensions: [".rs"],
    install: "rustup component add rust-analyzer",
  },
]

const LANGUAGE_IDS = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "typescriptreact",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascriptreact",
  ".py": "python",
  ".pyi": "python",
  ".go": "go",
  ".rs": "rust",
} as const satisfies { [ext: string]: string }

const isKnownExt = (ext: string): ext is keyof typeof LANGUAGE_IDS => Object.hasOwn(LANGUAGE_IDS, ext)

/** The LSP `languageId` for a file; unknown extensions use the extension itself. */
export function languageId(file: string): string {
  const ext = path.extname(file).toLowerCase()

  return isKnownExt(ext) ? LANGUAGE_IDS[ext] : ext.slice(1) || "plaintext"
}

/** Built-ins merged with the user's `lsp` config. Disabled servers are kept, marked, so the UI can say why. */
export function resolveServers(config: LspConfig | undefined): { def: ServerDef; disabled: boolean }[] {
  if (config === false) return BUILTIN.map((def) => ({ def, disabled: true }))
  const entries = typeof config === "object" ? config : {}
  const builtinIds = new Set(BUILTIN.map((def) => def.id))
  const merged = BUILTIN.map((def) => {
    const entry = entries[def.id]

    if (!entry) return { def, disabled: false }

    if (!("command" in entry)) return { def, disabled: true }

    return {
      def: {
        ...def,
        command: entry.command,
        extensions: entry.extensions ?? def.extensions,
        env: entry.env,
        initialization: entry.initialization,
      },
      disabled: entry.disabled === true,
    }
  })
  const custom = Object.entries(entries).flatMap(([id, entry]) =>
    builtinIds.has(id) || !("command" in entry)
      ? []
      : [
          {
            def: {
              id,
              name: id,
              command: entry.command,
              extensions: entry.extensions ?? [],
              install: "",
              env: entry.env,
              initialization: entry.initialization,
            },
            disabled: entry.disabled === true,
          },
        ],
  )

  // Custom servers come first so a user's server for an extension wins over a built-in one.
  return [...custom, ...merged]
}

/** The first enabled server that handles this file's extension. */
export function serverFor<T extends { def: ServerDef; disabled: boolean }>(servers: readonly T[], file: string) {
  const ext = path.extname(file).toLowerCase()

  return servers.find((server) => server.def.extensions.includes(ext) && !server.disabled)
}
