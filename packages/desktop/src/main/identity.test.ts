import { expect, test } from "bun:test"
import { isCollidingDevShortcut, resolveIdentity } from "./identity"

test.each([
  {
    channel: "dev",
    packaged: true,
    appName: "Krnl Dev",
    appID: "dev.krnl.app.dev",
    appUserModelID: "dev.krnl.app.dev",
  },
  {
    channel: "beta",
    packaged: true,
    appName: "Krnl Beta",
    appID: "dev.krnl.app.beta",
    appUserModelID: "dev.krnl.app.beta",
  },
  {
    channel: "prod",
    packaged: true,
    appName: "Krnl",
    appID: "dev.krnl.app",
    appUserModelID: "dev.krnl.app",
  },
  {
    channel: "local",
    packaged: false,
    appName: "Krnl Dev",
    appID: "dev.krnl.app.dev",
    appUserModelID: "dev.krnl.app.local",
  },
  {
    channel: "dev",
    packaged: false,
    appName: "Krnl Dev",
    appID: "dev.krnl.app.dev",
    appUserModelID: "dev.krnl.app.local",
  },
] as const)(
  "identity for $channel (packaged=$packaged) isolates unpackaged AUMID from installed channels",
  ({ channel, packaged, appName, appID, appUserModelID }) => {
    expect(resolveIdentity(channel, packaged)).toEqual({ appName, appID, appUserModelID })
  },
)

const installedExe = "C:\\Users\\user\\AppData\\Local\\Programs\\ai.opencode.desktop.dev\\OpenCode Dev.exe"

const devElectron = "D:\\repo\\node_modules\\electron\\dist\\electron.exe"

test.each([
  {
    name: "unpackaged Electron.lnk claiming the installed dev AUMID",
    shortcut: { appUserModelId: "dev.krnl.app.dev", target: devElectron },
    expected: true,
  },
  {
    name: "case-insensitive AUMID match",
    shortcut: { appUserModelId: "Dev.Krnl.App.Dev", target: devElectron },
    expected: true,
  },
  {
    name: "unpackaged Electron.lnk with the isolated local AUMID",
    shortcut: { appUserModelId: "dev.krnl.app.local", target: devElectron },
    expected: false,
  },
  {
    name: "unrelated app shortcut",
    shortcut: { appUserModelId: "com.example.other", target: devElectron },
    expected: false,
  },
  {
    name: "shortcut without an AUMID",
    shortcut: { target: devElectron },
    expected: false,
  },
  {
    name: "shortcut targeting the installed executable itself",
    shortcut: { appUserModelId: "dev.krnl.app.dev", target: installedExe.toLowerCase() },
    expected: false,
  },
])("isCollidingDevShortcut returns $expected for $name", ({ shortcut, expected }) => {
  expect(isCollidingDevShortcut(shortcut, "dev.krnl.app.dev", installedExe)).toBe(expected)
})
