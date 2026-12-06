// Bun embeds these files in the compiled Krnl binary and resolves them to readable paths at run time.
import typescript from "tree-sitter-wasms/out/tree-sitter-typescript.wasm" with { type: "file" }
import tsx from "tree-sitter-wasms/out/tree-sitter-tsx.wasm" with { type: "file" }
import javascript from "tree-sitter-wasms/out/tree-sitter-javascript.wasm" with { type: "file" }
import python from "tree-sitter-wasms/out/tree-sitter-python.wasm" with { type: "file" }
import go from "tree-sitter-wasms/out/tree-sitter-go.wasm" with { type: "file" }
import rust from "tree-sitter-wasms/out/tree-sitter-rust.wasm" with { type: "file" }
import java from "tree-sitter-wasms/out/tree-sitter-java.wasm" with { type: "file" }
import c_sharp from "tree-sitter-wasms/out/tree-sitter-c_sharp.wasm" with { type: "file" }
import type { GrammarLoader } from "./extract.js"
import type { Grammar } from "./languages.js"

const FILES = { typescript, tsx, javascript, python, go, rust, java, c_sharp } satisfies { [K in Grammar]: string }

export const loadGrammar: GrammarLoader = async (grammar) => new Uint8Array(await Bun.file(FILES[grammar]).arrayBuffer())
