import { css } from "@codemirror/lang-css"
import { go } from "@codemirror/lang-go"
import { html } from "@codemirror/lang-html"
import { java } from "@codemirror/lang-java"
import { javascript } from "@codemirror/lang-javascript"
import { json } from "@codemirror/lang-json"
import { markdown } from "@codemirror/lang-markdown"
import { python } from "@codemirror/lang-python"
import { rust } from "@codemirror/lang-rust"
import { yaml } from "@codemirror/lang-yaml"
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import type { Extension } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { tags as t } from "@lezer/highlight"
import type { LanguageKey } from "./model"

const C = {
  bg: "#0b0c0d",
  panel: "#111314",
  panel2: "#15181a",
  line: "#23272a",
  text: "#e6e8e6",
  muted: "#7d8580",
  dim: "#4f5652",
  accent: "#c6f432",
  selection: "#2a3320",
  keyword: "#c6f432",
  string: "#9fd8a6",
  number: "#e8b86d",
  type: "#8fc7e8",
  fn: "#e6e8e6",
  comment: "#5f6763",
  property: "#c9cfcb",
  invalid: "#ff6b6b",
} as const

/** Kernel look: near-black, one lime accent, hairlines, 2px corners, JetBrains Mono. */
export const kernelTheme = EditorView.theme(
  {
    "&": { color: C.text, backgroundColor: C.bg, height: "100%", fontSize: "13px" },
    ".cm-scroller": {
      fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", "Cascadia Code", Consolas, monospace',
      lineHeight: "1.55",
    },
    ".cm-content": { caretColor: C.accent, padding: "8px 0" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: C.accent, borderLeftWidth: "2px" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": {
      backgroundColor: C.selection,
    },
    ".cm-activeLine": { backgroundColor: "#121516" },
    ".cm-gutters": { backgroundColor: C.bg, color: C.dim, border: "none", borderRight: `1px solid ${C.line}` },
    ".cm-activeLineGutter": { backgroundColor: "#121516", color: C.muted },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 10px 0 14px" },
    ".cm-foldPlaceholder": { backgroundColor: C.panel2, border: `1px solid ${C.line}`, color: C.muted, borderRadius: "2px" },
    ".cm-matchingBracket, .cm-nonmatchingBracket": { backgroundColor: "#1d2414", outline: `1px solid ${C.dim}` },
    ".cm-searchMatch": { backgroundColor: "#3a4a1a", outline: `1px solid ${C.dim}` },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "#56701f" },
    ".cm-selectionMatch": { backgroundColor: "#1f2620" },
    ".cm-panels": { backgroundColor: C.panel, color: C.text, borderColor: C.line },
    ".cm-panels.cm-panels-top": { borderBottom: `1px solid ${C.line}` },
    ".cm-panels.cm-panels-bottom": { borderTop: `1px solid ${C.line}` },
    ".cm-panel.cm-search": { padding: "6px 10px", fontFamily: "inherit" },
    ".cm-panel input, .cm-panel button, .cm-textfield, .cm-button": {
      fontFamily: '"JetBrains Mono Variable", "JetBrains Mono", Consolas, monospace',
      fontSize: "12px",
      borderRadius: "2px",
    },
    ".cm-textfield": { backgroundColor: C.bg, border: `1px solid ${C.line}`, color: C.text },
    ".cm-textfield:focus": { borderColor: C.accent, outline: "none" },
    ".cm-button": { backgroundImage: "none", backgroundColor: C.panel2, border: `1px solid ${C.line}`, color: C.text },
    ".cm-tooltip": {
      backgroundColor: C.panel,
      border: `1px solid ${C.line}`,
      borderRadius: "2px",
      color: C.text,
      boxShadow: "0 8px 24px rgba(0,0,0,.5)",
    },
    ".cm-tooltip-autocomplete > ul": { fontFamily: "inherit", maxHeight: "18em" },
    ".cm-tooltip-autocomplete > ul > li": { padding: "2px 8px" },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "#1d2414", color: C.text },
    ".cm-completionMatchedText": { color: C.accent, textDecoration: "none", fontWeight: "600" },
    ".cm-completionDetail": { color: C.muted, fontStyle: "normal", marginLeft: "1em" },
    ".cm-completionInfo": { backgroundColor: C.panel, border: `1px solid ${C.line}`, padding: "6px 10px", maxWidth: "460px" },
    ".cm-diagnostic": { padding: "4px 8px", borderLeftWidth: "3px" },
    ".cm-diagnostic-error": { borderLeftColor: C.invalid },
    ".cm-diagnostic-warning": { borderLeftColor: C.number },
    ".cm-diagnostic-info, .cm-diagnostic-hint": { borderLeftColor: C.type },
    ".cm-lintRange-error": { backgroundImage: "none", textDecoration: `underline wavy ${C.invalid}`, textUnderlineOffset: "3px" },
    ".cm-lintRange-warning": { backgroundImage: "none", textDecoration: `underline wavy ${C.number}`, textUnderlineOffset: "3px" },
    ".cm-lintRange-info, .cm-lintRange-hint": { backgroundImage: "none", textDecoration: `underline dotted ${C.type}` },
    ".cm-lint-marker-error": { content: "none" },
    ".cm-fat-cursor": { background: `${C.accent} !important`, color: `${C.bg} !important` },
    "&:not(.cm-focused) .cm-fat-cursor": { background: "none !important", outline: `1px solid ${C.accent}` },
    ".cm-vim-panel": { backgroundColor: C.panel, color: C.muted, padding: "2px 10px", fontFamily: "inherit" },
    ".cm-vim-panel input": { color: C.text, fontFamily: "inherit" },
  },
  { dark: true },
)

export const kernelHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier], color: C.keyword },
    { tag: [t.string, t.special(t.string), t.regexp, t.character], color: C.string },
    { tag: [t.number, t.bool, t.null, t.atom], color: C.number },
    { tag: [t.typeName, t.className, t.namespace, t.tagName, t.standard(t.typeName)], color: C.type },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: C.fn, fontWeight: "600" },
    { tag: [t.propertyName, t.attributeName, t.labelName], color: C.property },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: C.comment, fontStyle: "italic" },
    { tag: [t.meta, t.processingInstruction, t.annotation], color: C.muted },
    { tag: [t.heading], color: C.accent, fontWeight: "700" },
    { tag: [t.link, t.url], color: C.type, textDecoration: "underline" },
    { tag: [t.emphasis], fontStyle: "italic" },
    { tag: [t.strong], fontWeight: "700" },
    { tag: [t.invalid], color: C.invalid },
    { tag: [t.punctuation, t.bracket, t.separator, t.operator], color: "#9aa29d" },
  ]),
)

/** CodeMirror language support for a language key. Plain text has none. */
export function languageExtension(key: LanguageKey): Extension {
  switch (key) {
    case "typescript":
      return javascript({ typescript: true })
    case "tsx":
      return javascript({ typescript: true, jsx: true })
    case "javascript":
      return javascript()
    case "jsx":
      return javascript({ jsx: true })
    case "python":
      return python()
    case "rust":
      return rust()
    case "go":
      return go()
    case "java":
      return java()
    case "json":
      return json()
    case "css":
      return css()
    case "html":
      return html()
    case "markdown":
      return markdown()
    case "yaml":
      return yaml()
    case "plain":
      return []
  }
}
