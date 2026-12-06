import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete"
import { linter, type Diagnostic } from "@codemirror/lint"
import { StateEffect, StateField, type EditorState, type Extension, type Text } from "@codemirror/state"
import { EditorView, hoverTooltip, showTooltip, ViewPlugin, type Tooltip, type ViewUpdate } from "@codemirror/view"
import type { useServerSDK } from "@/runtime/server/client"

export type LspApi = ReturnType<typeof useServerSDK>["api"]["lsp"]

export type LspTarget = { path: string; line: number; character: number }

type Location = { directory: string }

const SYNC_DELAY_MS = 250

const LINT_DELAY_MS = 600

/** LSP CompletionItemKind → CodeMirror completion type (icons and colours). */
const KIND_TYPES = {
  2: "method",
  3: "function",
  4: "function",
  5: "property",
  6: "variable",
  7: "class",
  8: "interface",
  9: "namespace",
  10: "property",
  13: "enum",
  14: "keyword",
  20: "enum",
  21: "constant",
  22: "class",
  25: "type",
} as const satisfies { [kind: number]: string }

const isKnownKind = (kind: number): kind is keyof typeof KIND_TYPES => Object.hasOwn(KIND_TYPES, kind)

const completionType = (kind: number | undefined) => (kind !== undefined && isKnownKind(kind) ? KIND_TYPES[kind] : "text")

/** A document offset as an LSP position (both count UTF-16 code units). */
export function toPosition(doc: Text, offset: number) {
  const line = doc.lineAt(offset)

  return { line: line.number - 1, character: offset - line.from }
}

/** An LSP position as a document offset, clamped to the document. */
export function toOffset(doc: Text, line: number, character: number) {
  if (line + 1 > doc.lines) return doc.length
  const info = doc.line(Math.max(1, line + 1))

  return Math.min(info.to, info.from + Math.max(0, character))
}

/** Markdown from the server as plain DOM: fenced code as monospace blocks, the rest as text paragraphs. */
export function renderMarkdown(markdown: string): HTMLElement {
  const root = document.createElement("div")
  root.className = "krnl-cm-doc"
  const parts = markdown.split(/```[a-zA-Z]*\n?/)

  parts.forEach((part, index) => {
    const text = part.trim()

    if (!text) return
    const element = document.createElement(index % 2 === 1 ? "pre" : "p")
    element.textContent = text
    root.appendChild(element)
  })

  return root
}

const setSignature = StateEffect.define<Tooltip | null>()

const signatureField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setSignature)) return effect.value

    if (!value || !transaction.docChanged) return value
    const pos = transaction.changes.mapPos(value.pos)

    return { ...value, pos }
  },
  provide: (field) => showTooltip.from(field),
})

function signatureTooltip(pos: number, signature: { label: string; parameters: readonly string[]; activeParameter?: number; documentation?: string }): Tooltip {
  return {
    pos,
    above: true,
    strictSide: false,
    create: () => {
      const dom = document.createElement("div")
      dom.className = "krnl-cm-signature"
      const active = signature.parameters[signature.activeParameter ?? 0]
      const start = active ? signature.label.indexOf(active) : -1

      if (start < 0) dom.textContent = signature.label
      else {
        dom.append(signature.label.slice(0, start))
        const mark = document.createElement("strong")
        mark.textContent = active ?? ""
        dom.append(mark, signature.label.slice(start + (active?.length ?? 0)))
      }

      return { dom }
    },
  }
}

/**
 * Language features from Krnl's language-server manager. Every request carries the buffer text, so
 * the server always answers about what is on screen, saved or not.
 */
export function lspExtensions(options: {
  api: LspApi
  location: Location
  path: string
  onDefinition: (target: LspTarget) => void
}): Extension {
  const { api, location, path } = options
  const text = (state: EditorState) => state.doc.toString()

  const at = (state: EditorState, offset: number) => ({ location, path, ...toPosition(state.doc, offset), text: text(state) })

  const sync = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined

      constructor(view: EditorView) {
        this.push(view)
      }

      push(view: EditorView) {
        clearTimeout(this.timer)
        this.timer = setTimeout(() => void api.sync({ location, path, text: text(view.state) }).catch(() => {}), SYNC_DELAY_MS)
      }

      update(update: ViewUpdate) {
        if (update.docChanged) this.push(update.view)
      }

      destroy() {
        clearTimeout(this.timer)
      }
    },
  )

  const complete = async (context: CompletionContext): Promise<CompletionResult | null> => {
    const word = context.matchBefore(/[\w$]+/)
    const afterDot = context.matchBefore(/[.:>]$/) !== null

    if (!word && !afterDot && !context.explicit) return null
    const items = await api.completion(at(context.state, context.pos)).catch(() => [])

    if (context.aborted || items.length === 0) return null

    const options = items.map(
      (item): Completion => ({
        label: item.label,
        apply: item.insertText ?? item.label,
        type: completionType(item.kind),
        detail: item.detail,
        info: item.documentation ? () => renderMarkdown(item.documentation ?? "") : undefined,
        boost: item.sortText ? -Math.min(99, item.sortText.charCodeAt(0) - 48) : 0,
      }),
    )

    return { from: word?.from ?? context.pos, options, validFor: /^[\w$]*$/ }
  }

  const hover = hoverTooltip(async (view, pos) => {
    const result = await api.hover(at(view.state, pos)).catch(() => null)

    if (!result?.contents) return null

    return { pos, above: true, create: () => ({ dom: renderMarkdown(result.contents) }) }
  })

  const lint = linter(
    async (view): Promise<Diagnostic[]> => {
      const diagnostics = await api.diagnostics({ location, path, text: text(view.state) }).catch(() => [])
      const doc = view.state.doc

      return diagnostics.map((item) => {
        const from = toOffset(doc, item.line, item.character)

        return {
          from,
          to: Math.max(from, toOffset(doc, item.endLine, item.endCharacter)),
          severity: item.severity === "hint" ? "info" : item.severity,
          message: item.message,
          source: item.source,
        }
      })
    },
    { delay: LINT_DELAY_MS },
  )

  // Signature help: opens on "(" or ",", closes on ")" or when the cursor leaves the call.
  const signature = ViewPlugin.fromClass(
    class {
      update(update: ViewUpdate) {
        if (!update.docChanged) return
        let typed = ""
        update.transactions.forEach((transaction) =>
          transaction.changes.iterChanges((_from, _to, _fromB, _toB, inserted) => {
            typed = inserted.toString()
          }),
        )

        if (typed === ")") {
          queueMicrotask(() => update.view.dispatch({ effects: setSignature.of(null) }))

          return
        }

        if (typed !== "(" && typed !== ",") return
        const view = update.view
        const pos = view.state.selection.main.head
        void api
          .signature(at(view.state, pos))
          .then((result) => view.dispatch({ effects: setSignature.of(result ? signatureTooltip(pos, result) : null) }))
          .catch(() => {})
      }
    },
  )

  const definition = EditorView.domEventHandlers({
    mousedown(event, view) {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })

      if (pos === null) return false
      event.preventDefault()
      void goToDefinition(view, pos)

      return true
    },
  })

  async function goToDefinition(view: EditorView, pos: number) {
    const [target] = await api.definition(at(view.state, pos)).catch(() => [])

    if (target) options.onDefinition({ path: target.path, line: target.line, character: target.character })
  }

  return [
    sync,
    autocompletion({ override: [complete], activateOnTyping: true, maxRenderedOptions: 80, icons: true }),
    hover,
    lint,
    signatureField,
    signature,
    definition,
    EditorView.domEventHandlers({
      keydown(event, view) {
        if (event.key === "Escape" && view.state.field(signatureField)) view.dispatch({ effects: setSignature.of(null) })

        return false
      },
    }),
  ]
}
