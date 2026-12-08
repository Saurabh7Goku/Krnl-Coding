# Changelog

Release notes for Krnl, newest first.

## v0.1.2 — 2026-12-08

- Hooks and checks in `krnl.json`: lint after every edit, and lint, typecheck, test and security checks the agent must pass before it finishes (up to 3 rounds). `"checks": "auto"` detects them from the project. `$TESTS` runs only the tests the code graph links to the changed files.
- `before_tool` hooks can reject a tool call (exit code 2), and `after_edit` / `before_done` hooks run any command you choose.
- App preview: the agent starts your dev server (`preview.servers` in `krnl.json`, or the project's `dev` script), opens it in Krnl's browser, and reads its logs. After it changes UI files, Krnl reloads the page and sends console errors back before it finishes. A chip above the composer shows the running server.
- Fixed the model list after it refreshes online: OpenCode's provider is recognized again, and image, video, voice and other models that had stopped working can be used.
- OpenCode's models, including its free ones, now appear only after you connect an OpenCode key (in Krnl, or with `KRNL_API_KEY`). OpenCode's service serves its free models only to its own app, so they always failed in Krnl.

## v0.1.1 — 2026-12-07

- Language-server errors now reach the agent from its first edit to a file. Reading a file starts its language server early, and patches report diagnostics too.
- Memory Graph caller links are confirmed by the project's language server where one is installed. Links that are still matched by name only are marked "(by name)", and the Health tab says which mode is active.
- New working bar above the composer: what the agent is doing now (editing, running, searching, thinking), steps finished, elapsed time, and Stop (Esc).
- Stop is now Escape only, so Ctrl+G always opens the Memory Graph.
- Fixed the desktop dev build and sign-in to OpenCode's hosted services after the rename.

## v0.1.0 — 2026-12-07

First Krnl release, for Windows.

- Kernel look: dark interface, JetBrains Mono, lime accent.
- AWS SSO sign-in for Amazon Bedrock, kept inside Krnl (your `~/.aws` files are never written).
- Model picker with filters for thinking, tools, vision, context size and price (Ctrl+M).
- Per-project code graph and notes memory for the agent, with the Memory Graph viewer (Ctrl+G).
- Code editor (Ctrl+E) with language servers: completion, hover, diagnostics, go to definition, references.
- Agent edits report language-server errors back to the agent.

Krnl is based on OpenCode v2.4.5; see NOTICE.
