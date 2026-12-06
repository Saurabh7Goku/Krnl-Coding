# Krnl Part 1 — Fork + Rebrand Basics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Windows build of OpenCode v2.4.5 that installs and runs as **Krnl** — own name, app ID, data folder, URL scheme, sidecar binary, icons and wording — with OpenCode's hosted services (updater, OpenCode provider, upsells) removed and Amazon Bedrock listed first.

**Architecture:** Fork at tag `v2.4.5`. Put every brand value in one module (`packages/util/src/brand.ts`) and point the few OS-identity sites at it. User-visible strings are rewritten by a re-runnable, idempotent codemod so upstream merges can be followed by one command. A brand-guard test fails if a merge brings OpenCode branding or removed services back.

**Tech Stack:** Bun 1.4.4, TypeScript, SolidJS, Electron 44 + electron-builder (NSIS), `bun:test`; new dev deps `sharp` (Apache-2.0) and `png-to-ico` (MIT) for icon generation.

**Spec:** `docs/superpowers/specs/2026-12-07-krnl-design.md` (§3 Constraints, §7.1 Fork + rebrand basics). Read it before starting.

## Global Constraints

- Base: `anomalyco/opencode` tag **`v2.4.5`** (commit the plan was written against: `38432afc`, version 2.4.5). Keep an `upstream` remote.
- Platform: Windows 11 only for building and testing; macOS/Linux configs must still type-check but are not built.
- Product name **`Krnl`** (`Krnl Dev`, `Krnl Beta` for those channels). Slug **`krnl`**. App IDs: prod **`dev.krnl.app`**, beta **`dev.krnl.app.beta`**, dev **`dev.krnl.app.dev`**, local (unpackaged AUMID) **`dev.krnl.app.local`**. URL scheme **`krnl`**. Sidecar binary **`krnl-server`** (`krnl-server.exe`, `krnl-server.version`). Installer artifact **`krnl-desktop-${os}-${arch}.${ext}`**.
- License: keep OpenCode's `LICENSE` (MIT) untouched; add `NOTICE`. No code from Zed (GPL-3). New deps must be MIT/Apache-2.0/BSD/ISC/OFL.
- **Change only what users or the OS see.** Internal identifiers stay as upstream: `@opencode/*` package names, `OPENCODE_*` environment variables, code symbols, project-level `opencode.json`/`AGENTS.md` file names. (Plan call: renaming 104 env vars and every package would conflict on every upstream merge; Krnl/OpenCode state isolation comes from the separate app ID and data folder instead.)
- Krnl must not read or write OpenCode's data (`~/.local/share/opencode`, `~/.config/opencode`, OpenCode's Electron profile) and must not register or answer `opencode://`.
- Bedrock via an existing AWS profile must keep working exactly as in upstream (spec anti-goal).
- Never write to the user's `~/.aws` files.

## Review Focus

1. **OpenCode installed on the same machine** — Krnl must use `…\krnl` data folders and ignore `opencode://` links; OpenCode keeps working. Pinned by Task 2 (data path test) and Task 3 (launch-links test).
2. **Existing config that selects an OpenCode-hosted model** (`opencode/…`, `opencode-go/…`) — Krnl must start and show the model as unavailable, not crash. Pinned by Task 4 (provider registry test) and Task 7 manual check 6.
3. **An upstream merge re-introduces "OpenCode" wording, the updater or upsell screens** — the codemod is idempotent and the brand-guard test fails. Pinned by Task 4 and Task 5 tests.
4. **Non-English UI language** — every locale is rebranded, not just English. Pinned by Task 5 (all-locales guard).
5. **User's Windows profile path contains spaces** (`C:\Users\First Last\…`) — sidecar `krnl-server.exe` must still launch. Pinned by Task 7 manual check 2.

---

### Task 1: Fork, baseline build, NOTICE, trim upstream automation

**Files:**
- Create: `NOTICE`
- Delete: `.github/workflows/{deploy*.yml,release*.yml,nightly-beta.yml,backfill-blockmaps.yml,bot-nix-hashes.yml,triage-*.yml,check-bot-scope.yml}` (keep `check*.yml` except `check-bot-scope.yml`)

**Interfaces:** Produces the `krnl` repository at the folder the owner chooses (referred to below as the repo root), branch `main` based on `v2.4.5`, remote `upstream`.

- [ ] **Step 1: Create the fork**

```powershell
git clone --branch v2.4.5 https://github.com/anomalyco/opencode.git krnl
cd krnl
git switch -c main
git remote rename origin upstream
```
Expected: `git describe --tags` prints `v2.4.5`.

- [ ] **Step 2: Install and record the baseline**

Run: `bun install` then `bun test --cwd packages/desktop` and `bun run typecheck`
Expected: install succeeds (postinstall fixes node-pty); desktop tests and typecheck pass. If anything fails on a clean v2.4.5, record it in `docs/krnl/baseline.md` — later tasks must not add failures.

- [ ] **Step 3: Write `NOTICE`**

Content: "Krnl is based on OpenCode (https://github.com/anomalyco/opencode), Copyright (c) 2025 opencode, licensed under the MIT License (see LICENSE)." followed by a "Third-party components added by Krnl" list (empty for now; later tasks append).

- [ ] **Step 4: Delete upstream publishing/triage workflows** listed above.

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "chore: fork OpenCode v2.4.5 as Krnl, add NOTICE, drop upstream release automation"
```

---

### Task 2: Brand module, desktop identity, separate data folder

**Files:**
- Create: `packages/util/src/brand.ts`
- Create: `packages/util/test/brand.test.ts`
- Modify: `packages/util/package.json` (export `./brand` the same way sibling modules are exported)
- Modify: `packages/util/src/global.ts:12` (`const app = "opencode"`)
- Modify: `packages/desktop/src/main/identity.ts` (appNames, appIDs, `LOCAL_APP_USER_MODEL_ID`, unpackaged fallbacks)
- Modify: `packages/desktop/package.json` (add `"@opencode/util": "workspace:*"` if not already a dependency; `homepage`, `author` → Krnl values or removed)
- Test: `packages/desktop/src/main/identity.test.ts`

**Interfaces:**
- Produces: `export const Brand: { readonly name: "Krnl"; readonly slug: "krnl"; readonly scheme: "krnl"; readonly sidecar: "krnl-server"; readonly appId: { readonly prod: "dev.krnl.app"; readonly beta: "dev.krnl.app.beta"; readonly dev: "dev.krnl.app.dev"; readonly local: "dev.krnl.app.local" } }` from `@opencode/util/brand`.

- [ ] **Step 1: Write the failing tests**

`packages/util/test/brand.test.ts`:
```ts
import { expect, test } from "bun:test"
import path from "path"
import { Brand } from "../src/brand"
import { Path } from "../src/global"

test("brand values", () => {
  expect(Brand).toEqual({
    name: "Krnl", slug: "krnl", scheme: "krnl", sidecar: "krnl-server",
    appId: { prod: "dev.krnl.app", beta: "dev.krnl.app.beta", dev: "dev.krnl.app.dev", local: "dev.krnl.app.local" },
  })
})

test("global data, config, cache and state live under krnl, never opencode", () => {
  for (const dir of [Path.data, Path.config, Path.cache, Path.state]) {
    expect(path.basename(dir)).toBe("krnl")
    expect(dir.toLowerCase()).not.toContain(`${path.sep}opencode`)
  }
})
```
In `identity.test.ts`, change the four expected rows to: dev → `Krnl Dev` / `dev.krnl.app.dev` / `dev.krnl.app.dev`; beta → `Krnl Beta` / `dev.krnl.app.beta` ×2; prod → `Krnl` / `dev.krnl.app` ×2; local (unpackaged) → `Krnl Dev` / `dev.krnl.app.dev` / `dev.krnl.app.local`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test --cwd packages/util test/brand.test.ts` and `bun test --cwd packages/desktop src/main/identity.test.ts`
Expected: FAIL (`../src/brand` not found; identity expects `OpenCode…`).

- [ ] **Step 3: Implement** `brand.ts` as a frozen `as const` object with the values above; `global.ts` uses `Brand.slug` for `app`; `identity.ts` builds names from `Brand.name` and IDs from `Brand.appId`.

- [ ] **Step 4: Run tests to verify they pass**

Run: the two commands from Step 2, then `bun run typecheck`
Expected: PASS; typecheck clean.

- [ ] **Step 5: Commit**

```powershell
git add packages/util packages/desktop
git commit -m "feat(krnl): brand module, Krnl app identity and krnl data folders"
```

---

### Task 3: URL scheme, sidecar binary name, installer config

**Files:**
- Modify: `packages/desktop/src/main/lifecycle/environment.ts:66` (`setAsDefaultProtocolClient`)
- Modify: `packages/desktop/src/main/lifecycle/launch-links.ts` (prefix filter)
- Modify: every `opencode-cli` reference in `packages/desktop/script/utils.ts`, `packages/desktop/script/dev.ts`, `packages/desktop/src/main/service/desktop-cli.ts`, `packages/desktop/src/main/service/sidecar-probe.ts`, `packages/desktop/perf/startup.bench.ts`, `packages/desktop/electron-builder.config.ts`
- Modify: `packages/desktop/electron-builder.config.ts` — `artifactName`, `APP_IDS` (use `Brand.appId`), every `productName`, `protocols.schemes`, `extraResources.filter`, `publish` → `null` for all channels (delete `updateFeed`), drop the `legacyDesktopEntry` OpenCode Linux shim
- Modify: `packages/desktop/resources/windows/installer.nsh` (any OpenCode names shown by the installer)
- Test: `packages/desktop/src/main/lifecycle/launch-links.test.ts` (create if absent), `packages/desktop/src/renderer/startup/deep-links.test.ts`, `packages/desktop/src/main/native/jump-list.test.ts`, `packages/desktop/electron-builder.config.test.ts`, `packages/desktop/src/main/service/cli-stages.test.ts`, `packages/desktop/src/main/service/desktop-cli-state.test.ts`

**Interfaces:**
- Consumes: `Brand` from Task 2.
- Produces: launch links are `krnl://…`; the bundled server is `resources/krnl-server(.exe)` with `krnl-server.version`.

- [ ] **Step 1: Write the failing tests**

`launch-links.test.ts` (new file, next to `launch-links.ts`, testing its exported `deepLinkArguments(argv: readonly string[])`):
```ts
expect(deepLinkArguments(["Krnl.exe", "krnl://open-project?directory=C:\\repo", "opencode://session/ses_a"]))
  .toEqual(["krnl://open-project?directory=C:\\repo"])
```
In the existing deep-link and jump-list tests replace `opencode://` fixtures with `krnl://`. In `electron-builder.config.test.ts` assert for the prod config: `appId === "dev.krnl.app"`, `productName === "Krnl"`, `artifactName === "krnl-desktop-${os}-${arch}.${ext}"`, `protocols.schemes` equals `["krnl"]`, `publish` is `null`, and `extraResources[0].filter` equals `["krnl-server", "krnl-server.exe", "krnl-server.version"]`. Update CLI-stage tests' expected paths to `krnl-server`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test --cwd packages/desktop`
Expected: FAIL on the assertions above.

- [ ] **Step 3: Implement** — replace literals with `Brand.scheme` / `Brand.sidecar` / `Brand.name` / `Brand.appId`; keep `windowsify()` handling of `.exe`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun test --cwd packages/desktop` and `bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git commit -am "feat(krnl): krnl:// scheme, krnl-server sidecar, Krnl installer, no update feed"
```

---

### Task 4: Remove OpenCode-hosted services and put Bedrock first

**Files:**
- Modify: `packages/gui-plugins/src/main.ts:11,29` and `packages/gui-plugins/src/renderer.ts:20-21,49` (unregister `updater`)
- Modify: `packages/core/src/plugin/internal.ts:120` and its registration list (remove `OpencodePlugin`)
- Modify: `packages/app/src/providers/catalog/order.ts` (`popularProviders`)
- Modify: render sites of upsell UI — `packages/app/src/providers/connect/dialog.tsx` (GoUpsellHero, ChatGPT welcome/usage-limit), `packages/app/src/session/screen.tsx` (usage-exceeded dialogs), `packages/app/src/session/composer/free-limit-panel.tsx` and `go-limit-tray.tsx` (remove their use where rendered)
- Create: `script/krnl/brand-guard.test.ts`
- Test: `packages/app/src/providers/catalog/order.test.ts` (create)

**Interfaces:**
- Produces: `popularProviders` starting with `"amazon-bedrock"`; the guard test, run with `bun test script/krnl`.

- [ ] **Step 1: Write the failing tests**

`order.test.ts`:
```ts
expect(popularProviders[0]).toBe("amazon-bedrock")
expect(popularProviders).not.toContain("opencode")
expect(popularProviders).not.toContain("opencode-go")
```
Exact new order: `["amazon-bedrock", "anthropic", "openai", "google", "openrouter", "github-copilot", "vercel", "claude-agent", "google-ai-plan"]`.

`script/krnl/brand-guard.test.ts` — scans source with `Bun.Glob`, test names and assertions:
- `"updater plugin is not registered"`: `packages/gui-plugins/src/main.ts` and `renderer.ts` contain no `from "./updater"` import.
- `"OpenCode provider plugin is not registered"`: `packages/core/src/plugin/internal.ts` contains no `OpencodePlugin`.
- `"no upsell UI is rendered"`: no file under `packages/app/src` other than the component's own file (and `*.lab.tsx`/tests) imports `go-upsell-hero`, `chatgpt-welcome`, `chatgpt-usage-limit`, `usage-exceeded`, `free-limit-panel` or `go-limit-tray`.
- `"no telemetry is configured"`: no file in `.github/`, `packages/desktop/script/`, `packages/desktop/electron.vite.config.ts` or any `.env*` sets `VITE_SENTRY_DSN` or `OTEL_EXPORTER_OTLP_ENDPOINT` (Sentry and OTLP in v2.4.5 only start when those are set; upstream set the DSN only in its release workflow, deleted in Task 1). v2.4.5 has no share-to-cloud feature, so spec §7.1's "share" item needs no work.
- `"no hard-coded OpenCode in UI source"`: no `.tsx` file under `packages/app/src`, `packages/ui/src`, `packages/gui-plugins/src`, `packages/desktop/src` contains the string literal text `OpenCode` outside comments and `*.lab.tsx`/tests (i18n files are covered by Task 5).

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test --cwd packages/app src/providers/catalog/order.test.ts` and `bun test script/krnl`
Expected: FAIL on each assertion.

- [ ] **Step 3: Implement** the removals and new order. Where removing a render site leaves an unused prop/branch, delete it; keep the component files themselves (smaller upstream diff). Hard-coded `OpenCode` in `.tsx` found by the guard: move to i18n keys or `Brand.name`.

- [ ] **Step 4: Run tests to verify they pass**

Run: the Step 2 commands, `bun run test:unit --cwd packages/app`, `bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git commit -am "feat(krnl): drop updater, OpenCode provider and upsells; Bedrock first"
```

---

### Task 5: Re-runnable string codemod for every locale

**Files:**
- Create: `script/krnl/rebrand-strings.ts`
- Create: `script/krnl/rebrand-strings.test.ts`
- Modify (by running the codemod): `packages/app/src/runtime/i18n/*.ts`, `packages/app/src/runtime/i18n/desktop-native.ts`, `packages/gui-plugins/src/*/i18n/*.ts`
- Modify: root `package.json` — add script `"krnl:rebrand": "bun script/krnl/rebrand-strings.ts"`

**Interfaces:**
- Produces: `export function rebrandText(source: string): string` and a CLI that rewrites all files matched by `KRNL_STRING_GLOBS = ["packages/app/src/runtime/i18n/*.ts", "packages/gui-plugins/src/*/i18n/*.ts"]`.

- [ ] **Step 1: Write the failing tests**

```ts
test("rewrites product name in values only", () => {
  expect(rebrandText(`"dialog.provider.description": "Connect services so OpenCode can use them.",`))
    .toBe(`"dialog.provider.description": "Connect services so Krnl can use them.",`)
  expect(rebrandText(`"provider.connect.opencode.name": "OpenCode",`))
    .toBe(`"provider.connect.opencode.name": "Krnl",`)
})
test("keeps URLs and lowercase identifiers", () => {
  const s = `"x": "See https://opencode.ai/docs and opencode.json",`
  expect(rebrandText(s)).toBe(s)
})
test("is idempotent", () => {
  const once = rebrandText(`"a": "OpenCode's agent",`)
  expect(rebrandText(once)).toBe(once)
})
test("all locales are rebranded", async () => {
  for (const glob of KRNL_STRING_GLOBS)
    for await (const file of new Bun.Glob(glob).scan("."))
      expect(await Bun.file(file).text()).not.toMatch(/\bOpenCode\b/)
})
```
Replacement rule: word-boundary, case-sensitive `OpenCode` → `Krnl` inside string literals only.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test script/krnl/rebrand-strings.test.ts`
Expected: FAIL (module missing, then "all locales" fails before the codemod runs).

- [ ] **Step 3: Implement** `rebrandText` and the CLI; run `bun run krnl:rebrand`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun test script/krnl` and `bun run test:unit --cwd packages/app` (i18n tests such as `desktop-native.test.ts` must still pass)
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add script/krnl package.json packages/app/src/runtime/i18n packages/gui-plugins/src
git commit -m "feat(krnl): rebrand UI strings in every locale with a re-runnable codemod"
```

---

### Task 6: Krnl mark, wordmark and Windows app icons

**Files:**
- Create: `packages/identity/krnl-mark.svg` (source of truth)
- Create: `packages/desktop/script/krnl-icons.ts`
- Modify: `packages/desktop/package.json` (devDependencies `sharp`, `png-to-ico`; script `"icons": "bun run script/krnl-icons.ts"`)
- Replace (generated): `packages/desktop/icons/{prod,dev,beta}/{32x32.png,64x64.png,128x128.png,128x128@2x.png,icon.png,icon.ico,Square*Logo.png,StoreLogo.png,dock.png}`; `packages/identity/mark*.png`, `mark.svg`, `mark-light.svg`
- Modify: `packages/ui/src/components/logo.tsx` (`Mark`, `Splash`), `packages/app/src/providers/opencode-logo.tsx`, `packages/app/src/new-session/wordmark.tsx`
- Modify: `NOTICE` (add sharp, png-to-ico, JetBrains Mono OFL if its glyph outlines are used)
- Test: `packages/desktop/script/krnl-icons.test.ts`, `packages/app/src/new-session/wordmark.test.tsx` (create)

**Interfaces:**
- Consumes: `Brand` (Task 2).
- Produces: `generateIcons(svgPath: string, outDir: string): Promise<string[]>` returning written file paths.

Mark design (spec §7.1/§7.2): square, background `#0b0c0d`; a vertical `#c6f432` bar from x 22%–30%, y 22%–78%; a lowercase `k` as outlined paths (JetBrains Mono Bold, `#e6e8e6`) spanning x 38%–78%. No text elements in the SVG. In the UI, `Mark` draws the bar + `k` using the existing CSS variables; the new-session wordmark becomes a static `▍krnl` (accent bar + `krnl` in the UI monospace) — the OpenCode letter animation is removed.

- [ ] **Step 1: Write the failing tests**

`krnl-icons.test.ts`: `generateIcons("packages/identity/krnl-mark.svg", tmp)` writes every filename listed above; `icon.ico` starts with bytes `00 00 01 00` and contains 16, 32, 48 and 256 px images; `128x128.png` is 128×128 (read with `sharp(...).metadata()`).
`wordmark.test.tsx`: rendering `NewSessionWordmark` produces text content `krnl` and no element with an OpenCode letter path.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test --cwd packages/desktop script/krnl-icons.test.ts` and `bun run test:unit --cwd packages/app`
Expected: FAIL.

- [ ] **Step 3: Implement** the SVG, the generator (sharp → PNGs, png-to-ico → ICO), run `bun run --cwd packages/desktop icons` for prod/dev/beta, and update the three components.

- [ ] **Step 4: Run tests to verify they pass**

Run: Step 2 commands, `bun test script/krnl`, `bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat(krnl): Krnl mark, wordmark and Windows icons"
```

---

### Task 7: Windows build and acceptance check

**Files:**
- Create: `docs/krnl/part1-acceptance.md` (filled-in checklist with results)

- [ ] **Step 1: Full automated suite**

Run: `bun run typecheck`, `bun test --cwd packages/desktop`, `bun run test:unit --cwd packages/app`, `bun test --cwd packages/util`, `bun test script/krnl`
Expected: all PASS, no new failures versus `docs/krnl/baseline.md`.

- [ ] **Step 2: Build the installer**

Run: `bun run --cwd packages/desktop build` then `bun run --cwd packages/desktop pack`
Expected: `packages/desktop/dist/krnl-desktop-win-x64.exe` exists.

- [ ] **Step 3: Manual acceptance** — install on the Windows machine (with OpenCode Desktop also installed if available) and record pass/fail for each:
1. Start menu, taskbar, window title and installer all say **Krnl** with the Krnl icon.
2. Install into a user profile path containing a space (or run from such a path): the app starts and Task Manager shows `krnl-server.exe`.
3. Data appears under `%USERPROFILE%\.local\share\krnl` (and `.config\krnl`), nothing new under `…\opencode`; OpenCode Desktop still opens with its own sessions.
4. `start krnl://open-project?directory=C:\` opens Krnl; `start opencode://…` does not open Krnl.
5. Settings show no "Check for updates"; no OpenCode Zen/Go, ChatGPT or usage-limit screens appear anywhere; the provider list starts with Amazon Bedrock.
6. With a config that still selects an `opencode/…` model, Krnl starts and shows that model as unavailable.
7. Connect Amazon Bedrock with an existing AWS SSO profile (`aws sso login --profile <name>` beforehand) and get a reply from a Bedrock model — identical behaviour to upstream.
8. Switch UI language to one non-English locale: no "OpenCode" visible.

- [ ] **Step 4: Commit**

```powershell
git add docs/krnl
git commit -m "docs(krnl): part 1 acceptance results"
```

## After this plan

Plans for parts 2–5 (Kernel look; AWS SSO sign-in + model picker; code graph + notes + Memory Graph viewer; editor + language-server manager) are written one at a time after part 1 lands, against the same spec.
