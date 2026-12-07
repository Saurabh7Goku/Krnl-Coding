import { ensurePluginRuntime, provides } from "@krnl/plugin/runtime"
import { Plugin, PluginContextProvider, usePlugin } from "@krnl/plugin/tui"
import { ensureRuntimePluginSupport } from "@opentui/solid/runtime-plugin-support/configure"

ensurePluginRuntime()
ensureRuntimePluginSupport({
  additional: {
    "@krnl/plugin/tui": { Plugin, PluginContextProvider, usePlugin },
  },
  preserve: provides,
})
