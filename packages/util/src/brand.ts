/**
 * Krnl's product identity: the one place user-visible and OS-level brand values live.
 * Internal identifiers (package names, OPENCODE_* variables) deliberately stay upstream's.
 */
export const Brand = Object.freeze({
  name: "Krnl",
  slug: "krnl",
  scheme: "krnl",
  sidecar: "krnl-server",
  appId: Object.freeze({
    prod: "dev.krnl.app",
    beta: "dev.krnl.app.beta",
    dev: "dev.krnl.app.dev",
    local: "dev.krnl.app.local",
  }),
} as const)

export type Brand = typeof Brand
