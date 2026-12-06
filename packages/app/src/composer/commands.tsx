import { useCommand, type CommandOption } from "@/shell/commands/command"
import { useLanguage } from "@/runtime/i18n/language"
import { DialogSelectModel } from "@/providers/models/select-dialog"
import { useLocal, type ModelSelection } from "@/providers/models/selection"
import { useDialog } from "@opencode/ui/context/dialog"
import { useSessionLayout } from "@/session/session-layout"
import { useWorkspaceLocation } from "@/workspaces/location"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"
import { toaster } from "@opencode/ui/toast"
import { statusBar } from "@/shell/status-bar/model"
import { DialogMemoryGraph } from "@/graph/dialog"
import { compact } from "@/graph/model"
import { useCodeEditor } from "@/editor/dialog"
import { dirtyCount } from "@/editor/store"
import { createEffect, onCleanup } from "solid-js"
import { createConfigReloadState, transitionConfigReload, type ConfigReloadEvent } from "@/composer/reload-machine"

const withCategory = (category: string) => {
  return (option: Omit<CommandOption, "category">): CommandOption => ({
    ...option,
    category,
  })
}

export const useComposerCommands = (input: { model?: ModelSelection } = {}) => {
  const command = useCommand()
  const dialog = useDialog()
  const language = useLanguage()
  const local = useLocal()
  const workspace = useWorkspaceLocation()
  const { params } = useSessionLayout()
  const data = useData()
  const sdk = useServerSDK()
  const model = input.model ?? local.model
  const modelCommand = withCategory(language.t("command.category.model"))
  const agentCommand = withCategory(language.t("command.category.agent"))
  const providerCommand = withCategory(language.t("command.category.provider"))
  const viewCommand = withCategory(language.t("command.category.view"))
  const serverCommand = withCategory(language.t("command.category.server"))

  // Mirrors the TUI's `/connect`, which the Console's setup steps tell people to run.
  const connectProvider = async () => {
    const { DialogConnectProvider } = await import("@/providers/connect/dialog")
    // Like the TUI, the model chosen after connecting applies to this composer.
    void dialog.show(() => <DialogConnectProvider directory={workspace().directory} selection={model} />)
  }

  // Mirrors the TUI's `/reload`. The server rebuilds every loaded location and announces the changed agents,
  // commands, models and skills, so the data layer refreshes them without restarting the app.
  // The result still reports after this composer unmounts: toasts are app-wide.
  let reloadState = createConfigReloadState()
  let reloadToast: number | undefined

  const reloadConfig = (event: ConfigReloadEvent) => {
    const next = transitionConfigReload(reloadState, event)
    reloadState = next.state
    next.effects.forEach((effect) => {
      if (effect.type === "reload.run")
        return void sdk.api.location.reload().then(
          () => reloadConfig({ type: "reload.succeeded", attempt: effect.attempt }),
          (cause: unknown) => reloadConfig({ type: "reload.failed", attempt: effect.attempt, cause }),
        )

      if (effect.type === "toast.pending.show")
        return void (reloadToast = showToast({
          variant: "loading",
          title: language.t("command.config.reload.pending"),
          persistent: true,
        }))

      if (effect.type === "toast.pending.dismiss") {
        if (reloadToast !== undefined) toaster.dismiss(reloadToast)
        reloadToast = undefined

        return
      }

      if (effect.type === "toast.succeeded")
        return void showToast({ variant: "success", title: language.t("command.config.reload.done") })

      showToast({
        variant: "error",
        title: language.t("command.config.reload.failed"),
        description: formatServerError(effect.cause, language.t),
      })
    })
  }

  const chooseModel = () => {
    void dialog.show(() => <DialogSelectModel model={model} />)
  }

  // The status bar names the model this composer sends to; clicking it opens the picker.
  createEffect(() => {
    const current = model.current()

    if (!current) return statusBar.remove("model")
    const variant = model.variant.current({ providerID: current.provider.id, modelID: current.id })
    statusBar.set({
      id: "model",
      align: "right",
      order: 20,
      text: variant ? `${current.name} · ${variant}` : current.name,
      title: `${current.provider.name} · Ctrl+M to change`,
      onClick: chooseModel,
    })
  })
  onCleanup(() => statusBar.remove("model"))

  const openGraph = () => void dialog.show(() => <DialogMemoryGraph />)

  const openEditor = useCodeEditor()

  // The status bar shows the editor, with how many files have unsaved changes.
  createEffect(() => {
    const unsaved = dirtyCount()
    statusBar.set({
      id: "editor",
      align: "right",
      order: 25,
      tone: unsaved > 0 ? "warn" : "muted",
      text: unsaved > 0 ? `editor · ${unsaved} unsaved` : "editor",
      title: "Code editor · Ctrl+E",
      onClick: () => openEditor(),
    })
  })
  onCleanup(() => statusBar.remove("editor"))

  // The status bar shows the project's graph: indexing progress, or its size and that it is fresh.
  createEffect(() => {
    const directory = workspace().directory
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false

    const poll = async () => {
      const status = await sdk.api.graph.status({ location: { directory } }).catch(() => undefined)

      if (stopped) return

      if (status) {
        const indexing = status.status === "indexing"
        const progress = status.total > 0 ? ` ${Math.floor((status.done / status.total) * 100)}%` : "…"
        statusBar.set({
          id: "graph",
          align: "right",
          order: 30,
          tone: indexing ? "warn" : status.status === "error" ? "error" : "muted",
          text: indexing ? `graph · indexing${progress}` : `graph · ${compact(status.symbols)} symbols`,
          title: status.message ?? `${status.files} files, ${status.links} links, ${status.notes} notes · Ctrl+G to explore`,
          onClick: openGraph,
        })
      }

      timer = setTimeout(() => void poll(), status?.status === "indexing" ? 2000 : 15000)
    }

    void poll()
    onCleanup(() => {
      stopped = true
      clearTimeout(timer)
      statusBar.remove("graph")
    })
  })

  const viewUsage = async () => {
    const { DialogUsage } = await import("@/usage/dialog")
    const current = model.current()

    // Console refuses with 402 only when the workspace can't pay, which the dialog explains.
    const last = params.id
      ? data.session.message.list(params.id)?.findLast((message) => message.type === "assistant")
      : undefined

    void dialog.show(() => (
      <DialogUsage
        location={workspace().ref}
        model={current && { providerID: current.provider.id, modelID: current.id, name: current.name }}
        credits={last?.type === "assistant" && last.error?.status === 402}
        onSwitchModel={chooseModel}
      />
    ))
  }

  command.register("composer", () => [
    modelCommand({
      id: "model.choose",
      title: language.t("command.model.choose"),
      description: language.t("command.model.choose.description"),
      keybind: "mod+m,mod+'",
      slash: "model",
      onSelect: chooseModel,
    }),
    modelCommand({
      id: "model.variant.cycle",
      title: language.t("command.model.variant.cycle"),
      description: language.t("command.model.variant.cycle.description"),
      keybind: "shift+mod+d",
      onSelect: () => model.variant.cycle(),
    }),
    // Only for a model that has other speeds, so nothing about speeds shows for the rest.
    ...(model.speed?.list().length
      ? [
          modelCommand({
            id: "model.speed.cycle",
            title: language.t("command.model.speed.cycle"),
            description: language.t("command.model.speed.cycle.description"),
            slash: "speed",
            onSelect: () => model.speed?.cycle(),
          }),
        ]
      : []),
    viewCommand({
      id: "editor.open",
      title: "Code editor",
      description: "Open files in Krnl's editor, with language-server completion and diagnostics",
      keybind: "mod+e",
      onSelect: () => openEditor(),
    }),
    viewCommand({
      id: "graph.open",
      title: "Memory graph",
      description: "Explore this project's code graph and the agent's notes",
      keybind: "mod+g",
      onSelect: openGraph,
    }),
    viewCommand({
      id: "usage.view",
      title: language.t("command.usage.view"),
      description: language.t("command.usage.view.description"),
      onSelect: () => void viewUsage(),
    }),
    providerCommand({
      id: "provider.connect",
      title: language.t("command.provider.connect"),
      description: language.t("command.provider.connect.description"),
      slash: "connect",
      onSelect: connectProvider,
    }),
    serverCommand({
      id: "config.reload",
      title: language.t("command.config.reload"),
      description: language.t("command.config.reload.description"),
      slash: "reload",
      onSelect: () => reloadConfig({ type: "reload.requested" }),
    }),
    agentCommand({
      id: "agent.cycle",
      title: language.t("command.agent.cycle"),
      description: language.t("command.agent.cycle.description"),
      keybind: "mod+.",
      slash: "agent",
      disabled: !local.agent.visible(),
      onSelect: () => local.agent.move(1),
    }),
    agentCommand({
      id: "agent.cycle.reverse",
      title: language.t("command.agent.cycle.reverse"),
      description: language.t("command.agent.cycle.reverse.description"),
      keybind: "shift+mod+.",
      disabled: !local.agent.visible(),
      onSelect: () => local.agent.move(-1),
    }),
  ])
}
