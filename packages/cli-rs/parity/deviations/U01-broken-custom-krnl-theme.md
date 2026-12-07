# U01: a broken custom `krnl` theme falls back to the built-in one

**TypeScript.** A custom theme file named `krnl` replaces the built-in `krnl` theme
(`packages/tui/src/theme/index.ts:42-52`), and `krnl` is the theme every failed theme falls back to. When the
custom `krnl` is malformed, that fallback fails too: the `selected` memo rethrows for `krnl`
(`packages/tui/src/context/theme.tsx:298-308`), so the TUI stops. For example, `setCustomThemes({ krnl: { base:
{} } })` makes `parseTheme(allThemes().krnl)` throw `Invalid theme: krnl value is an invalid value`.

**Rust.** `ThemeState` (`crates/ui/src/theme/state.rs`) shows the failed theme's error toast as for any broken
theme, then loads the built-in `krnl` theme and logs `custom theme krnl: <message>; using the built-in
krnl theme`. This holds whether the broken custom `krnl` was selected or was the fallback of another theme
(a broken custom theme, or `system` without a terminal palette).

**Reason.** Defects the TypeScript client shares are fixed in Rust and recorded as deviations. A broken theme file should not stop the client.
