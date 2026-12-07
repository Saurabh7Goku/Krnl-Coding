import path from "node:path"
import { KRNL_CHANNEL } from "./version"

export function databasePath(data: string) {
  const filename =
    process.env.KRNL_DB ??
    (["latest", "dev", "beta", "next", "prod"].includes(KRNL_CHANNEL) ||
    process.env.KRNL_DISABLE_CHANNEL_DB === "1" ||
    process.env.KRNL_DISABLE_CHANNEL_DB === "true"
      ? "krnl.db"
      : `krnl-${KRNL_CHANNEL.replace(/[^a-zA-Z0-9._-]/g, "-")}.db`)
  return filename === ":memory:" ? filename : path.resolve(data, filename)
}
