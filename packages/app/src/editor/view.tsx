import { closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete"
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands"
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from "@codemirror/language"
import { lintKeymap } from "@codemirror/lint"
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search"
import { Compartment, EditorSelection, EditorState, type Extension } from "@codemirror/state"
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view"
import { vim } from "@replit/codemirror-vim"
import { createEffect, on, onCleanup, onMount } from "solid-js"
import { kernelHighlight, kernelTheme, languageExtension } from "./codemirror"
import { lspExtensions, toOffset, toPosition, type LspApi, type LspTarget } from "./lsp"
import { languageFor } from "./model"
import type { Reveal, Tab } from "./store"

export type ViewHandle = {
  focus: () => void
  /** The cursor as an LSP position, for definition / references from the keyboard. */
  cursor: () => { line: number; character: number } | undefined
  /** Replaces the active buffer's text (reload from disk, conflict resolution). */
  replace: (path: string, text: string) => void
}

const vimSlot = new Compartment()

const readOnlySlot = new Compartment()

/**
 * The CodeMirror surface. One EditorView; each tab keeps its own EditorState (with its undo history)
 * and the view swaps states when the active tab changes.
 */
export function CodeView(props: {
  tab: Tab
  vim: boolean
  lsp?: { api: LspApi; directory: string }
  reveal?: Reveal
  onChange: (path: string, text: string) => void
  onCursor: (line: number, column: number, selections: number) => void
  onDefinition: (target: LspTarget) => void
  ref?: (handle: ViewHandle) => void
}) {
  let host: HTMLDivElement | undefined
  let view: EditorView | undefined
  const states = new Map<string, EditorState>()
  let current: string | undefined

  const extensions = (tab: Tab): Extension[] => {
    const language = languageFor(tab.path)

    const features = props.lsp && !tab.readOnly
      ? lspExtensions({ api: props.lsp.api, location: { directory: props.lsp.directory }, path: tab.path, onDefinition: props.onDefinition })
      : []

    return [
      vimSlot.of(props.vim ? vim() : []),
      lineNumbers(),
      highlightActiveLineGutter(),
      foldGutter({ openText: "▾", closedText: "▸" }),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      rectangularSelection(),
      crosshairCursor(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        ...lintKeymap,
        indentWithTab,
      ]),
      EditorState.lineSeparator.of(tab.lineBreak),
      readOnlySlot.of(EditorState.readOnly.of(tab.readOnly !== undefined)),
      languageExtension(language),
      kernelTheme,
      kernelHighlight,
      features,
      EditorView.updateListener.of((update) => {
        const path = current

        if (!path) return

        if (update.docChanged) props.onChange(path, update.state.doc.toString())

        if (update.docChanged || update.selectionSet) {
          const head = update.state.selection.main.head
          const line = update.state.doc.lineAt(head)
          props.onCursor(line.number, head - line.from + 1, update.state.selection.ranges.length)
        }
      }),
    ]
  }

  const stateFor = (tab: Tab) => states.get(tab.path) ?? EditorState.create({ doc: tab.text, extensions: extensions(tab) })

  const show = (tab: Tab) => {
    if (!view) return

    if (current) states.set(current, view.state)
    current = tab.path
    const state = stateFor(tab)
    states.set(tab.path, state)
    view.setState(state)
    // The vim setting may have changed while this tab was in the background.
    view.dispatch({ effects: vimSlot.reconfigure(props.vim ? vim() : []) })
  }

  const revealAt = (reveal: Reveal) => {
    if (!view || reveal.path !== current) return
    const offset = toOffset(view.state.doc, reveal.line, reveal.character)
    view.dispatch({
      selection: EditorSelection.cursor(offset),
      effects: EditorView.scrollIntoView(offset, { y: "center" }),
    })
    view.focus()
  }

  onMount(() => {
    if (!host) return
    view = new EditorView({ parent: host })
    show(props.tab)

    if (props.reveal) revealAt(props.reveal)
    props.ref?.({
      focus: () => view?.focus(),
      cursor: () => (view ? toPosition(view.state.doc, view.state.selection.main.head) : undefined),
      replace: (path, text) => {
        const state = path === current ? view?.state : states.get(path)

        if (!state || state.doc.toString() === text) return
        const transaction = state.update({ changes: { from: 0, to: state.doc.length, insert: text } })

        if (path === current) view?.dispatch(transaction)
        else states.set(path, transaction.state)
      },
    })
  })

  createEffect(
    on(
      () => props.tab.path,
      () => show(props.tab),
      { defer: true },
    ),
  )

  createEffect(
    on(
      () => props.vim,
      (on) => view?.dispatch({ effects: vimSlot.reconfigure(on ? vim() : []) }),
      { defer: true },
    ),
  )

  createEffect(
    on(
      () => props.reveal?.nonce,
      () => props.reveal && revealAt(props.reveal),
      { defer: true },
    ),
  )

  onCleanup(() => {
    // Keep nothing: tab text lives in the store; reopening rebuilds states from it.
    view?.destroy()
    states.clear()
  })

  // Escape belongs to the editor (vim, completion, search). CodeMirror has handled it by the time it bubbles
  // here; marking it handled stops the dialog layer from closing the editor.
  const keepEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") event.preventDefault()
  }

  return <div ref={host} data-slot="krnl-editor-code" data-owns-escape onKeyDown={keepEscape} />
}
