/**
 * Generates Krnl's Windows/desktop icons from packages/identity/krnl-mark.svg.
 *   bun run --cwd packages/desktop icons
 */
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import pngToIco from "png-to-ico"
import sharp from "sharp"

const PNG_SIZES = {
  "32x32.png": 32,
  "64x64.png": 64,
  "128x128.png": 128,
  "128x128@2x.png": 256,
  "icon.png": 512,
  "dock.png": 256,
  "Square30x30Logo.png": 30,
  "Square44x44Logo.png": 44,
  "Square71x71Logo.png": 71,
  "Square89x89Logo.png": 89,
  "Square107x107Logo.png": 107,
  "Square142x142Logo.png": 142,
  "Square150x150Logo.png": 150,
  "Square284x284Logo.png": 284,
  "Square310x310Logo.png": 310,
  "StoreLogo.png": 50,
} satisfies Record<string, number>

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

export async function generateIcons(svgPath: string, outDir: string): Promise<string[]> {
  const svg = await Bun.file(svgPath).arrayBuffer()
  const render = (size: number) => sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png().toBuffer()
  await mkdir(outDir, { recursive: true })
  const written: string[] = []

  for (const [name, size] of Object.entries(PNG_SIZES)) {
    const file = path.join(outDir, name)
    await writeFile(file, await render(size))
    written.push(file)
  }

  const ico = path.join(outDir, "icon.ico")
  await writeFile(ico, await pngToIco(await Promise.all(ICO_SIZES.map(render))))
  written.push(ico)

  return written
}

export async function generateIdentityMarks(svgPath: string, identityDir: string) {
  const svg = await Bun.file(svgPath).arrayBuffer()

  for (const size of [96, 192, 512])
    await writeFile(
      path.join(identityDir, `mark-${size}x${size}.png`),
      await sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png().toBuffer(),
    )
  await writeFile(path.join(identityDir, "mark-512x512-light.png"), await sharp(Buffer.from(svg), { density: 384 }).resize(512, 512).png().toBuffer())
  await Bun.write(path.join(identityDir, "mark.svg"), Bun.file(svgPath))
  await Bun.write(path.join(identityDir, "mark-light.svg"), Bun.file(svgPath))
}

/** The web app favicons in packages/ui (the renderer loads these too). */
export async function generateFavicons(svgPath: string, faviconDir: string) {
  const svg = await Bun.file(svgPath).arrayBuffer()
  const render = (size: number) => sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png().toBuffer()

  const pngs = {
    "apple-touch-icon.png": 180,
    "apple-touch-icon-v3.png": 180,
    "favicon-96x96.png": 96,
    "favicon-96x96-v3.png": 96,
    "web-app-manifest-192x192.png": 192,
    "web-app-manifest-512x512.png": 512,
  } satisfies Record<string, number>

  for (const [name, size] of Object.entries(pngs)) await writeFile(path.join(faviconDir, name), await render(size))

  const ico = await pngToIco(await Promise.all([16, 32, 48].map(render)))

  for (const name of ["favicon.ico", "favicon-v3.ico"]) await writeFile(path.join(faviconDir, name), ico)

  for (const name of ["favicon.svg", "favicon-v3.svg"]) await Bun.write(path.join(faviconDir, name), Bun.file(svgPath))
}

if (import.meta.main) {
  const root = path.join(import.meta.dir, "..", "..", "..")
  const svg = path.join(root, "packages", "identity", "krnl-mark.svg")

  for (const channel of ["prod", "beta", "dev"])
    await generateIcons(svg, path.join(import.meta.dir, "..", "icons", channel))
  await generateIdentityMarks(svg, path.join(root, "packages", "identity"))
  await generateFavicons(svg, path.join(root, "packages", "ui", "src", "assets", "favicon"))
  console.log("Krnl icons generated")
}
