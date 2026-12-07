import { Provider } from "../../provider.js"
import { krnl } from "../krnl.js"

export type Settings = Provider.SettingsOf<typeof krnl, "system-one">

export const model = Provider.entrypoint(krnl, { api: "system-one" })
