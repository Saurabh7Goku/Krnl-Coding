import path from "node:path"
import { createManager, type LspManager } from "./manager.js"
import type { LspConfig } from "./servers.js"

const managers = new Map<string, { manager: LspManager; config: string }>()

/**
 * The language servers for one project directory, shared by the editor, the code graph and the
 * agent's tools. A config change replaces the manager (old servers are shut down).
 */
export function lspFor(directory: string, config?: LspConfig): LspManager {
  const key = path.resolve(directory).toLowerCase()
  const configKey = JSON.stringify(config ?? null)
  const existing = managers.get(key)

  if (existing && existing.config === configKey) return existing.manager

  if (existing) void existing.manager.shutdown()
  const manager = createManager({ root: directory, config })
  managers.set(key, { manager, config: configKey })

  return manager
}

/** The manager for a directory only if one was already created (never starts anything). */
export function existingLsp(directory: string): LspManager | undefined {
  return managers.get(path.resolve(directory).toLowerCase())?.manager
}

export async function shutdownAll() {
  await Promise.all([...managers.values()].map(({ manager }) => manager.shutdown()))
  managers.clear()
}
