# Krnl app preview — design

**Status:** approved by the user on 2026-12-07. **Builds on:** `feat/hooks-checks` (the finish gate in `packages/core/src/checks/`).

## Intent

Agents in Krnl should start the user's app, open it in Krnl's own browser, and check the UI by themselves — "seamlessly, just like Claude Code". The user wants to watch it happen beside the conversation and not babysit dev servers.

## What exists

`@krnl/plugin-browser` is built in and on by default: tabs in the desktop Review pane, ~40 Code Mode tools (`tools.browser.*`: tabs, navigate, snapshot, click/fill, screenshot, console, network, Lighthouse, traces, heap), and a `browser` skill with a "check a UI change" recipe. Missing: anything that starts, names, reuses or stops the app's dev server, waits for its port, or opens it; and nothing makes the agent look at the page before finishing.

## Goals

1. Named dev servers in `krnl.json` under `preview`: `{ name, command, port, url?, cwd?, env? }`. With none configured, detect one from the project's `dev` (or `start`) script and the framework's default port.
2. First-class agent tools (not Code Mode only): `preview_start` (start or reuse, wait for the port, open a browser tab, return tab id and URL), `preview_logs`, `preview_list`, `preview_stop`. Servers belong to the project, outlive a session, and stop when Krnl quits.
3. Desktop: the Review pane shows the app when a preview starts; the working bar shows a chip like `dev · localhost:5173`.
4. Automatic UI check: when the agent edited UI files (`.tsx .jsx .css .scss .html .vue .svelte .astro`) and a preview is running, the finish gate reloads the preview tab and collects console errors; errors go back to the agent like failing checks. `preview.check: false` turns it off.
5. The `browser` skill gains the start → open → check recipe.

## Non-goals

A second browser engine; remote/tunnelled previews (the plugin already has tunnel code; out of scope); visual-diff screenshots; multi-browser testing.

## Anti-goals

Orphaned dev servers after Krnl exits; a check that loops forever on a flaky page; a server started without the user seeing it.

## Approaches considered

- **Extend the existing browser + add a preview service (chosen).** Reuses tabs, CDP, console capture and the Review pane; adds only the server lifecycle and the gate.
- **A separate embedded browser.** Duplicates `plugin-browser`; rejected.
- **Agent-driven only (no automatic check).** Cheaper, but the agent often skips the look; the user chose the automatic check.

## Decided by the user

Approach above, including the automatic console-error check at finish (on by default, can be turned off).

## Left to the builder

Port detection details, readiness timeout (default 60 s), the exact chip styling, how many log lines `preview_logs` keeps (default last 500).
