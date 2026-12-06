import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import type { GrammarLoader } from "./extract.js"

const require = createRequire(import.meta.url)

export const loadGrammar: GrammarLoader = async (grammar) =>
  new Uint8Array(await readFile(require.resolve(`tree-sitter-wasms/out/tree-sitter-${grammar}.wasm`)))
