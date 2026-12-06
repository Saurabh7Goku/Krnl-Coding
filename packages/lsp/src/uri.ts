import path from "node:path"

const WINDOWS_DRIVE = /^([a-zA-Z]):/

/** An absolute path as a `file://` URI. Windows drive letters go lower case, as VS Code-family servers emit them. */
export function toUri(file: string, windows = process.platform === "win32"): string {
  if (!windows) return "file://" + file.split("/").map(encodeURIComponent).join("/")
  const normal = file.replace(/\\/g, "/").replace(WINDOWS_DRIVE, (_, drive: string) => `${drive.toLowerCase()}:`)

  return "file:///" + normal.split("/").map(encodeURIComponent).join("/").replace(/^([a-z])%3A/, "$1:")
}

/** A `file://` URI back to a native path. Accepts `c%3A`, `C:`, and either slash style. */
export function fromUri(uri: string, windows = process.platform === "win32"): string {
  if (!windows) return decodeURIComponent(uri.replace(/^file:\/\//i, ""))
  const rest = decodeURIComponent(uri.replace(/^file:\/\/\/?/i, ""))

  return rest.replace(/\//g, "\\").replace(WINDOWS_DRIVE, (_, drive: string) => `${drive.toUpperCase()}:`)
}

/** A key that is equal for two spellings of the same file (case-insensitive on Windows). */
export function pathKey(file: string, windows = process.platform === "win32"): string {
  const resolved = windows ? path.win32.normalize(file) : path.posix.normalize(file)

  return windows ? resolved.toLowerCase() : resolved
}
