import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import sharp from "sharp"
import { generateIcons } from "./krnl-icons"

const svg = path.join(import.meta.dir, "..", "..", "identity", "krnl-mark.svg")

test("generates every Windows icon from the Krnl mark", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "krnl-icons-"))

  try {
    const files = (await generateIcons(svg, dir)).map((file) => path.basename(file))
    expect(files).toContain("icon.ico")
    expect(files).toContain("128x128.png")
    expect(files).toContain("StoreLogo.png")

    const ico = new Uint8Array(await Bun.file(path.join(dir, "icon.ico")).arrayBuffer())
    expect([...ico.slice(0, 4)]).toEqual([0, 0, 1, 0])
    // ICONDIR count: 7 images (16, 24, 32, 48, 64, 128, 256).
    expect(ico[4] | (ico[5] << 8)).toBe(7)

    const meta = await sharp(path.join(dir, "128x128.png")).metadata()
    expect([meta.width, meta.height]).toEqual([128, 128])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
