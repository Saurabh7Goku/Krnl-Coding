import { createEffect, createMemo, onCleanup, Show } from "solid-js"
import { useDialog } from "@opencode/ui/context/dialog"
import { useIntegrations } from "@/providers/catalog/integrations"
import { ServerProvider } from "@/runtime/server/current"
import { useServers } from "@/runtime/server/registry"
import { awsStatusItem, BEDROCK_INTEGRATION } from "./aws"
import { statusBar } from "./model"

function AwsFeed() {
  const dialog = useDialog()
  const integrations = useIntegrations(() => undefined)

  const signIn = async () => {
    const { DialogConnectProvider } = await import("@/providers/connect/dialog")
    void dialog.show(() => <DialogConnectProvider defaultLocation />)
  }

  createEffect(() => {
    if (!integrations.ready()) return
    const bedrock = integrations.list().find((integration) => integration.id === BEDROCK_INTEGRATION)
    statusBar.set({ id: "aws", ...awsStatusItem(bedrock?.connections, signIn) })
  })
  onCleanup(() => statusBar.remove("aws"))

  return null
}

/**
 * Keeps the status bar's entries in step with this computer's server. The shell sits outside any server's context,
 * so, like the home screen's tip, this reads the current server's default Location. Renders nothing.
 */
export function StatusBarFeeds() {
  const servers = useServers()
  const server = createMemo(() => servers.list.find(servers.current))

  return (
    <Show when={server()} keyed>
      {(conn) => (
        <ServerProvider conn={conn}>
          <AwsFeed />
        </ServerProvider>
      )}
    </Show>
  )
}
