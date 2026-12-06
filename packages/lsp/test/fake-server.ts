// A tiny language server for tests: answers initialize, completion, hover, definition, references,
// and publishes one diagnostic per line containing "BAD". "CRASH" in a document makes it exit.
import { createDecoder, encodeMessage } from "../src/framing.js"

const send = (message: object) => process.stdout.write(encodeMessage(message))

const decode = createDecoder((raw) => {
  const message = raw as { id?: number; method?: string; params?: any }

  if (message.method === "initialize") return send({ jsonrpc: "2.0", id: message.id, result: { capabilities: { completionProvider: {} } } })

  if (message.method === "textDocument/didOpen" || message.method === "textDocument/didChange") {
    const uri = message.params.textDocument.uri
    const text: string = message.params.textDocument.text ?? message.params.contentChanges[0].text

    if (text.includes("CRASH")) {
      process.stderr.write("fatal: asked to crash\n")
      process.exit(3)
    }

    // Ask the client something, as real servers do, before publishing.
    send({ jsonrpc: "2.0", id: 900, method: "workspace/configuration", params: { items: [{}] } })
    const diagnostics = text
      .split("\n")
      .flatMap((line, index) =>
        line.includes("BAD") ? [{ range: { start: { line: index, character: 0 }, end: { line: index, character: 3 } }, severity: 1, message: "bad line" }] : [],
      )

    return send({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri, diagnostics } })
  }

  if (message.method === "textDocument/completion")
    return send({ jsonrpc: "2.0", id: message.id, result: { isIncomplete: false, items: [{ label: "alpha", kind: 3, documentation: { kind: "markdown", value: "**doc**" } }, { label: "beta" }] } })

  if (message.method === "textDocument/hover")
    return send({ jsonrpc: "2.0", id: message.id, result: { contents: { language: "ts", value: "const alpha: number" } } })

  if (message.method === "textDocument/definition" || message.method === "textDocument/references")
    return send({
      jsonrpc: "2.0",
      id: message.id,
      result: [{ uri: message.params.textDocument.uri, range: { start: { line: 2, character: 4 }, end: { line: 2, character: 9 } } }],
    })

  if (message.method === "shutdown") return send({ jsonrpc: "2.0", id: message.id, result: null })

  if (message.method === "exit") process.exit(0)

  if (message.id !== undefined && message.method) send({ jsonrpc: "2.0", id: message.id, result: null })
})

process.stdin.on("data", (chunk: Uint8Array) => decode(chunk))
