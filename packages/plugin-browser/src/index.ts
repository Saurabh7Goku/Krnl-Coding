import { Plugin } from "@krnl/plugin/effect"
import { Effect } from "effect"
import type { Session } from "@krnl/schema/session"
import { BrowserConnection } from "./connection.js"
import { PreviewCheck } from "./preview-check.js"
import { PreviewHost } from "./preview-host.js"
import { PreviewTools } from "./preview-tools.js"
import { BrowserTools } from "./tools.js"

export default Plugin.define({
  id: "krnl.browser",
  effect: (ctx) =>
    Effect.gen(function* () {
      const connection = yield* BrowserConnection.make(ctx)
      yield* BrowserTools.register(ctx, connection)
      const pages = BrowserTools.pages(connection)
      const preview = yield* PreviewTools.register(ctx, pages)
      const host = yield* PreviewHost.Reference
      yield* PreviewCheck.install(
        ctx,
        PreviewCheck.make<Session.ID>({
          // Without a preview host there are no preview tabs, so the check never runs either way.
          enabled: () => host?.checkEnabled() ?? Effect.succeed(true),
          tabs: preview.tabsFor,
          reload: (sessionID, tabID) => pages.reload(sessionID, tabID),
          errors: (sessionID, tabID) => pages.errors(sessionID, tabID),
        }),
      )
    }),
})
