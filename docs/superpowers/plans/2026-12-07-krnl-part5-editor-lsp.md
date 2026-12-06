# Krnl Part 5 — Code Editor + Language-Server Manager

> Executed natively (approved: "Native but not just part 1 but all").

**Goal:** a CodeMirror 6 editor inside Krnl with language features, backed by one set of language servers per project that also serves the agent's edit/write tools and the code graph.

**Spec:** `docs/superpowers/specs/2026-12-07-krnl-design.md` §7.5

## Design calls (spec §8 leaves these to the builder)

- **Sharing.** The core-side manager is the only LSP client of each server process. The editor, graph and agent call high-level operations on it: sync, completion, hover, signature, definition, references, diagnostics. If the editor ran `@codemirror/lsp-client` against a shared process, two clients would `initialize` the same server and disagree on document versions. So the editor uses CodeMirror's own completion, tooltip and lint extensions fed by the manager.
- **Binaries.** These are found on PATH, then in the project's `node_modules/.bin`. They are not downloaded. A missing server is shown greyed in the UI with the command to install it.
- **Layout.** The editor is a large overlay (Ctrl+E), like the Memory Graph. Its buffers live in a module store, so closing the overlay never loses edits. A status bar item shows unsaved files.
- **Agent edits.** Open tabs are checked against disk every 3 s while the overlay is open, and on window focus, using fs.read with ETag. If the buffer is clean, it reloads in place. If it is dirty, a banner offers to review the agent's change in a `@codemirror/merge` diff and then Keep mine, Take theirs, or merge by hand.

## Tasks

1. **`packages/lsp`** (new, private)
   - `framing.ts`: Content-Length encode and an incremental decoder.
   - `servers.ts`: built-in table (typescript, python, go, rust), merged with the `Config.LSP` shape (`false` turns everything off; an entry with `disabled` turns one off; custom entries are added).
   - `which.ts`: resolves a binary using PATH, PATHEXT and node_modules/.bin. A `.cmd` shim runs via `cmd /c`.
   - `client.ts`: JSON-RPC over stdio, the initialize handshake, and document sync.
   - `manager.ts`: one manager per project. It starts servers on demand and stops them after 10 min idle. It provides `status`, `sync`, `completion`, `hover`, `signature`, `definition`, `references`, `diagnostics(path)` (touch from disk, wait up to 3 s), and `shutdown`.
   - `registry.ts`: `lspFor(project)`.
   - Tests: framing round trip and split chunks; server resolution and config merge; and a manager test against a fake stdio server script (completion, diagnostics, crash shows as `failed` with its reason).
2. **Server API** `server.lsp`: `lsp.status`, `lsp.sync` (POST path, text, version), `lsp.completion`, `lsp.hover`, `lsp.signature`, `lsp.definition`, `lsp.references`, `lsp.diagnostics`. Wire the protocol, handler and client codegen.
3. **Agent diagnostics:** the edit and write tools append up to 10 error diagnostics for the edited file. This fills the two TODOs and is skipped when no server is running for that language, so it never delays the edit by more than 3 s.
4. **Editor UI** `packages/app/src/editor/`
   - Store: tabs, dirty state, ETag, vim toggle.
   - Kernel CodeMirror theme and language-by-extension.
   - Overlay with a file tree (fs.list), tabs, breadcrumbs, and status (line:col, language, LSP state).
   - Keys: Ctrl+P quick open (fs.find), Ctrl+S save, Ctrl+Shift+S save all, Ctrl+F search, F12 definition, Shift+F12 references panel, Ctrl+W close tab (asks when dirty).
   - Vim toggle and the agent-edit merge flow.
5. **Wire-ups:** the graph "Open in editor" button is enabled and opens at the line. Health shows the "Exact links" row with LSP state. `code_callers` upgrades candidates to `exact` via references when a server is running.
6. **Verify live**, then commit and push.

## Review focus

- A missing server binary must show greyed with its install command, never as a silent failure.
- A server crash mid-session: requests fail fast with a reason, and the next request restarts it (at most 3 restarts in 5 min).
- Windows paths ↔ `file:///C:/...` URIs (drive letter case, spaces): one helper with tests.
- Saving over a file the agent changed must never lose either side.
- Large files (>2 MB) open read-only without language features.
