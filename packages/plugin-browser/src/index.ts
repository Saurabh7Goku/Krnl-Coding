import { Plugin } from "@krnl/plugin/effect"
import { Effect } from "effect"
import { BrowserConnection } from "./connection.js"
import { PreviewTools } from "./preview-tools.js"
import { BrowserTools } from "./tools.js"

export default Plugin.define({
  id: "krnl.browser",
  effect: (ctx) =>
    Effect.gen(function* () {
      const connection = yield* BrowserConnection.make(ctx)
      yield* BrowserTools.register(ctx, connection)
      const pages = BrowserTools.pages(connection)
      yield* PreviewTools.register(ctx, pages)
    }),
})
