import { Plugin } from "@krnl/plugin/tui"
import { createMermaidCodeBlockRenderer } from "./markdown.js"
import { resolveKrnlDiagramPalette } from "./palette.js"

export default Plugin.define({
  id: "krnl.merman",
  setup(context) {
    context.markdown.registerCodeBlockRenderer(
      "mermaid",
      createMermaidCodeBlockRenderer(context.renderer, () => ({
        colors: resolveKrnlDiagramPalette(context.theme, context.themeMode),
      })),
    )
  },
})
