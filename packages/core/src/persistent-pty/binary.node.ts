export const available = true

export async function resolveBinary() {
  return process.env.KRNL_PTY_BIN || "opencode-pty"
}
