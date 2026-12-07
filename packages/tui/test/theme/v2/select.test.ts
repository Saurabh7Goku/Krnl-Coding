import { expect, test } from "bun:test"
import { selectTheme, selectThemeMode, supportsThemeMode, themeModes } from "@krnl/theme/tui"
import { getKrnlClassicTheme } from "../../../src/theme"

test("selects complete light and dark themes independently", () => {
  const light = selectTheme(getKrnlClassicTheme(), "light")
  const dark = selectTheme(getKrnlClassicTheme(), "dark")
  expect(selectTheme(getKrnlClassicTheme())).toEqual(light)
  expect(light.hue).toEqual(getKrnlClassicTheme().light.hue)
  expect(dark.text).toEqual(getKrnlClassicTheme().base.text)
  expect(dark.hue).toEqual(getKrnlClassicTheme().dark.hue)
  expect(selectThemeMode(getKrnlClassicTheme(), "dark")).toEqual({ theme: dark, mode: "dark" })
})

test("selects the available mode when the requested mode is missing", () => {
  const lightOnly = { base: getKrnlClassicTheme().base, light: getKrnlClassicTheme().light } as const
  const darkOnly = { base: getKrnlClassicTheme().base, dark: getKrnlClassicTheme().dark } as const

  expect(themeModes(lightOnly)).toEqual(["light"])
  expect(themeModes(darkOnly)).toEqual(["dark"])
  expect(supportsThemeMode(lightOnly, "light")).toBeTrue()
  expect(supportsThemeMode(lightOnly, "dark")).toBeFalse()
  expect(selectThemeMode(lightOnly, "dark")).toEqual({ theme: selectTheme(getKrnlClassicTheme(), "light"), mode: "light" })
  expect(selectThemeMode(darkOnly, "light")).toEqual({ theme: selectTheme(getKrnlClassicTheme(), "dark"), mode: "dark" })
})
