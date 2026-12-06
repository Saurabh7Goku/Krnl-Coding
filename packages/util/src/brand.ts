/**
 * Krnl's product identity: the one place user-visible and OS-level brand values live.
 * Internal identifiers (package names, OPENCODE_* variables) deliberately stay upstream's.
 */
export const Brand = Object.freeze({
  name: "Krnl",
  slug: "krnl",
  scheme: "krnl",
  sidecar: "krnl-server",
  urls: Object.freeze({
    repo: "https://github.com/Saurabh7Goku/Krnl-Coding",
    issues: "https://github.com/Saurabh7Goku/Krnl-Coding/issues",
    docs: "https://github.com/Saurabh7Goku/Krnl-Coding#readme",
  }),
  appId: Object.freeze({
    prod: "dev.krnl.app",
    beta: "dev.krnl.app.beta",
    dev: "dev.krnl.app.dev",
    local: "dev.krnl.app.local",
  }),
} as const)

export type Brand = typeof Brand
