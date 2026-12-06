import { existsSync, statSync } from "node:fs"
import path from "node:path"

export type Resolved = { file: string; args: string[]; windowsVerbatimArguments: boolean } | undefined

const isFile = (file: string) => existsSync(file) && statSync(file).isFile()

/** Executable suffixes to try, in the order Windows itself would. */
function suffixes(windows: boolean, env: NodeJS.ProcessEnv) {
  if (!windows) return [""]
  const pathext = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)

  return ["", ...pathext.map((ext) => ext.toLowerCase())]
}

/** Finds a binary: the project's node_modules/.bin first, then PATH. */
export function findBinary(
  name: string,
  options: { root: string; env?: NodeJS.ProcessEnv; windows?: boolean },
): string | undefined {
  const env = options.env ?? process.env
  const windows = options.windows ?? process.platform === "win32"
  const exts = suffixes(windows, env)
  const join = windows ? path.win32.join : path.posix.join

  if (name.includes("/") || name.includes("\\")) {
    const absolute = windows ? path.win32.resolve(options.root, name) : path.posix.resolve(options.root, name)

    return exts.map((ext) => absolute + ext).find(isFile)
  }

  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH"
  const dirs = [join(options.root, "node_modules", ".bin"), ...(env[pathKey] ?? "").split(windows ? ";" : ":")]

  for (const dir of dirs.filter(Boolean)) {
    // On Windows the bare name (a POSIX shell script in node_modules/.bin) is not runnable; skip it.
    for (const ext of windows ? exts.filter(Boolean) : exts) {
      const candidate = join(dir, name + ext)

      if (isFile(candidate)) return candidate
    }
  }

  return undefined
}

/**
 * How to spawn a command. Windows `.cmd`/`.bat` shims (npm installs these) cannot be spawned
 * directly since Node 20, so they run through `cmd.exe /c` with verbatim, quoted arguments.
 */
export function resolveCommand(
  command: readonly string[],
  options: { root: string; env?: NodeJS.ProcessEnv; windows?: boolean },
): Resolved {
  const [name, ...rest] = command

  if (!name) return undefined
  const file = findBinary(name, options)

  if (!file) return undefined
  const windows = options.windows ?? process.platform === "win32"

  if (windows && /\.(cmd|bat)$/i.test(file)) {
    const quoted = [file, ...rest].map((arg) => `"${arg.replace(/"/g, '""')}"`).join(" ")

    return { file: options.env?.ComSpec ?? process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", `"${quoted}"`], windowsVerbatimArguments: true }
  }

  return { file, args: rest, windowsVerbatimArguments: false }
}
