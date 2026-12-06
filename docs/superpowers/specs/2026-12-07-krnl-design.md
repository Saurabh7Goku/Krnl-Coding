# Krnl — Design

Date: 2026-12-07
Status: approved 2026-12-07 (builder check done; owner answered: Windows only, no WSL/SSH). Additions approved the same day from mockups: Memory Graph viewer, one graph per project, model picker, UI quality bar.

## 1. Intent

Krnl is a desktop AI coding app the owner uses for their own development, built as a rebranded and extended fork of **OpenCode** (MIT). It must:

- use LLMs through **Amazon Bedrock**, signed in with **AWS SSO (IAM Identity Center)** from inside the app;
- give the agent a **code graph + linked notes memory** so it finds code without grepping and reading whole files, spending far fewer tokens;
- add a **real code editor with language autocomplete**, the first piece of Zed-style editor functionality;
- look and feel like its own product, in the **Kernel** visual direction (below), with every OpenCode mark removed.

It is personal-use first. Selling it later is a possibility the owner raised at the start, so nothing in the design should make that harder (license hygiene, clean branding).

## 2. Goals, non-goals, anti-goals

**Goals**
1. Krnl builds and runs on Windows as its own app (own name, icon, app ID, data folder), side by side with any installed OpenCode.
2. One click "Sign in with AWS" → browser login → pick account / role / region → Bedrock models work. No terminal, no `aws sso login`.
3. The agent answers "where / who calls / what breaks if" questions from the code graph, reading only the exact lines it needs. Target: **≥3× fewer tokens and fewer tool calls than grep-only, with no loss of accuracy**, measured by a built-in eval (§7.4).
4. The agent remembers decisions and gotchas as notes attached to the files and symbols they concern, and sees them when it touches that code.
5. You can open, edit and save files in Krnl with syntax highlighting, autocomplete, hover, go-to-definition, find references, diagnostics, multi-cursor and optional vim mode.
6. The whole UI uses the Kernel look, and the UI/UX is a deliberate highlight of the product, not an afterthought (quality bar in §7.2).
7. **Memory Graph viewer:** the user can explore the whole code graph and the notes of the current project visually, and each project has its own, completely separate graph (§7.4).
8. **Model picker:** the user can search all available LLMs by name and filter them by thinking capability and other features (§7.3).

**Non-goals (this design)**
- AI ghost-text / inline edit prediction (owner explicitly dropped it).
- Embeddings / vector search (may come later as an add-on to the graph).
- Zed's other features: git panel, debugger, project-wide search & replace, live collaboration, extension marketplace. These are later phases, each with its own design.
- macOS / Linux release builds (keep them compiling; don't test or ship yet).
- Code signing, auto-update server, payments, licensing keys.
- Mobile / web versions of Krnl.
- WSL and SSH workspaces (owner works on Windows only). The graph, language-server manager, editor language features and AWS sign-in only need to work when the server runs locally on Windows. OpenCode's existing `ssh`/`wsl` plugins are left as they are; Krnl features may simply be unavailable there.
- *(my call)* The terminal UIs (`packages/cli`, `packages/tui`, `packages/cli-rs`) as a Krnl product. Only the server binary the desktop app bundles is renamed; the TUIs are left as upstream code, not shipped, not rebranded, and get no AWS sign-in flow or graph UI. This keeps upstream merges cheap.

**Anti-goals (failure even if it "works")**
- Bedrock that works in OpenCode today stops working in Krnl.
- The graph gives confident wrong answers. Every graph answer must carry `file:line` evidence and, where resolution is a guess, say so.
- The fork drifts so far from upstream that OpenCode fixes (security, provider updates) can no longer be merged.
- Any code copied from Zed (GPL-3) — this would force Krnl to be GPL.
- Touching or overwriting the user's existing `~/.aws` files without being asked.

## 3. Constraints

- **Licenses.** OpenCode is MIT: keep its LICENSE and add a NOTICE crediting it. Zed is GPL-3: study its behaviour, never copy its code. All new dependencies must be MIT / Apache-2.0 / BSD / ISC / OFL (fonts).
- **Platform.** Owner develops on Windows 11. OpenCode's toolchain is Bun + TypeScript + SolidJS + Electron 44; `node-pty` is used for terminals.
- **Upstream moves fast.** OpenCode's default branch is `dev` and changes daily. Fork from a **tagged release**, keep an `upstream` remote, and keep Krnl changes in clearly separated places so periodic merges stay feasible.
- **Name risk.** "KRNL" is widely associated online with a Roblox script executor, and there are pending US trademark applications for KRNL in the software class (serials 97715738, 98186050). Harmless for personal use; must be cleared before any public or paid release.

## 4. What exists in OpenCode today (relevant parts)

Read from the `anomalyco/opencode` `dev` branch on 2026-12-07; the builder should re-confirm against the tag they fork.

| Area | Where | What it does |
|---|---|---|
| Desktop shell | `packages/desktop` | Electron 44 app, electron-builder config, icons in `packages/desktop/icons`, `packages/desktop/resources` |
| UI | `packages/app` (SolidJS), `packages/ui`, `packages/session-ui`, `packages/theme` | All screens; themes live in `packages/theme` |
| Brand assets | `packages/identity`, `packages/app/src/providers/opencode-logo.tsx` | Logo marks |
| GUI plugins | `packages/gui-plugins/src/{terminal,file,review,ssh,wsl,browser,updater,…}` | Terminal (ghostty-web + node-pty), file tree + read-only file viewer with comments, diff review, auto-updater |
| Agent core | `packages/core` | Agent loop, SQLite via drizzle, tools in `packages/core/src/tool/plugin/*` (`grep`, `glob`, `read`, `edit`, `patch`, `shell`, `subagent`, `skill`, `todo`, `session-search`, MCP) |
| Memory today | `packages/core/src/plugin/home-memory.ts` | A personal workspace folder of markdown notes the agent may read/write; nothing indexed |
| LLM providers | `packages/ai/src/providers/amazon-bedrock*`, `packages/ai/src/protocols/utils/bedrock-auth.ts` | Bedrock via Converse API; credentials from the AWS default chain (`fromNodeProviderChain({ ignoreCache: true, profile })`), so it already reads SSO caches written by `aws sso login`. `CredentialSource` accepts static credentials **or an Effect resolved per request** — the hook Krnl's sign-in plugs into |
| Provider UI | `packages/app/src/providers/connect/*` | Connect dialogs, including OpenCode/ChatGPT upsells to remove |
| Language servers | `packages/schema/src/config/lsp.ts`, `packages/app/src/settings/workspaces/project-lsp.ts` | Config schema and a settings screen exist, but **there is no LSP runtime**: `packages/core/src/file-mutation.ts:191` and `packages/core/src/tool/plugin/edit.ts:254` say "TODO … after LSP runtime exists" (checked at commit `38432afc`). Krnl must build the language-server manager itself, honouring this existing config shape |

## 5. Approaches considered

### 5.1 Base project
| Option | Trade-off | Verdict |
|---|---|---|
| **OpenCode** (MIT, Electron + SolidJS) | Agent-first, very active, Bedrock built in, web tech makes a full UI revamp cheap; no real code editor | **Chosen** |
| Zed (GPL-3, Rust/GPUI) | Best editor, native Bedrock + SSO; UI revamp is heavy Rust work; GPL forces source release if sold | Rejected |
| VS Code fork + Cline | Familiar editor; monthly upstream merges, no MS marketplace, Void's pause shows the upkeep cost | Rejected |
| Hermes Agent (MIT, Python) | Strong general agent with Bedrock; not code-centric (no editor, no diff review) | Rejected as base; its "learns over time" idea informs §7 notes |

### 5.2 Agent memory
| Option | Trade-off | Verdict |
|---|---|---|
| **Native code graph + linked notes in SQLite** | Most of the measured savings (≈6–10× fewer tokens in published tests), zero running cost, local, shares the editor's language servers, can drive Krnl UI | **Chosen** |
| Same + embeddings | Better on vague "where is X handled" questions; Bedrock embedding cost + index upkeep; evidence for the gain is mixed | Later add-on |
| Bundle Codebase-Memory MCP (MIT) | Fastest to ship, proven; separate binary, doesn't share LSP, can't drive Krnl UI | Rejected (useful as a reference implementation and benchmark baseline) |
| Graphiti / Cognee / Mem0 knowledge-graph memory | Built for chat facts; LLM call on every write costs tokens; needs a graph DB | Rejected |

### 5.3 Editor
| Option | Trade-off | Verdict |
|---|---|---|
| **CodeMirror 6** (MIT) | Small, fast, fully themeable, official LSP client, multi-cursor built in, vim add-on | **Chosen** |
| Monaco | Familiar VS Code feel; heavy, hard to de-VS-Code the look, more LSP glue | Rejected |

### 5.4 Look
Three directions were mocked up (Kernel, Ember, Paper). Owner picked **Kernel**.

## 6. Build order (agreed with owner)

1. Fork + rebrand basics
2. Kernel look
3. AWS SSO sign-in
4. Code graph + notes memory
5. Code editor with language autocomplete

Each part gets its own implementation plan and ships working before the next starts.

## 7. Design of each part

### 7.1 Fork + rebrand basics
- Fork OpenCode at the latest stable tag into a `krnl` repository; add `upstream` remote.
- Product name, window titles, app ID (`dev.krnl.app` — builder may adjust), executable name, installer name, URL/protocol scheme, user-data folder, config file names and env-var prefixes become Krnl's, so Krnl and OpenCode can be installed side by side without sharing state.
- Replace every logo/icon (`packages/identity`, desktop icons, favicon, in-app logo components) with the Krnl wordmark: lowercase `krnl` in the UI monospace preceded by an acid-lime bar (`▍krnl`), as in the mockup.
- Remove OpenCode-hosted services from the UI and defaults: OpenCode Zen/Go upsells, ChatGPT welcome/upsell screens, telemetry and share-to-cloud features, and the auto-updater feed (disable the updater; no Krnl update server yet).
- Bedrock is the default and first-listed provider. Other providers stay available but are not promoted.
- Keep OpenCode's LICENSE; add `NOTICE` crediting OpenCode (MIT) and listing other bundled licenses.
- Keep renames mechanical and centralised (a single brand constants module where possible) to keep upstream merges cheap.

### 7.2 Kernel look
Design tokens (implement in `packages/theme` as the default and only shipped theme for now):

| Token | Value |
|---|---|
| background | `#0b0c0d` |
| panel | `#111314` |
| line / border | `#23272a` |
| text | `#e6e8e6` |
| muted text | `#7d8580` |
| accent | `#c6f432` (acid lime), text on accent `#0b0c0d` |
| radius | 2px |
| UI + code font | JetBrains Mono (bundled, OFL), fallback Cascadia Code, Consolas |
| syntax | keywords accent; functions text; strings `#9fb4a6`; numbers accent; comments `#4f5652` italic |

Rules: one accent colour only, used for the active thing (selected file, primary button, tool name, status OK). Dense spacing. Sharp corners. Status bar always shows AWS sign-in state, account/role/region, current model, and graph freshness. The approved mockup is `docs/krnl/mockups/krnl-look.html` (option A).

All existing screens are restyled to these tokens; layout changes beyond the mockup (sidebar → chat → editor, status bar) are left to the builder.

**Quality bar (applies to every Krnl screen, owner asked for "amazing" UI/UX):**
- Every action is reachable by keyboard and listed in the command palette (Ctrl K); new screens get shortcuts (Memory Graph `Ctrl G`, model picker `Ctrl M`).
- Every screen has designed loading, empty and error states. Nothing shows a blank panel or a raw error.
- Interactions respond within 100 ms; anything slower shows progress.
- Information is never hidden silently: unavailable things are shown greyed with the reason.
- The approved mockups are the reference: `docs/krnl/mockups/krnl-look.html` (main window, option A) and `docs/krnl/mockups/krnl-graph-and-models.html` (Memory Graph, model picker).

### 7.3 AWS SSO sign-in
**Flow**
1. Settings → "Sign in with AWS": user enters the IAM Identity Center **start URL** and **SSO region** (remembered).
2. Krnl registers a public OIDC client and runs the browser login (authorization-code + PKCE where supported, device-code as fallback) using `@aws-sdk/client-sso-oidc`.
3. With the access token, Krnl lists accounts and roles (`@aws-sdk/client-sso` `ListAccounts`, `ListAccountRoles`); user picks account, role and **Bedrock region**.
4. Krnl gets role credentials (`GetRoleCredentials`) and supplies them to the Bedrock provider through `bedrock-auth.ts`'s per-request `CredentialSource` Effect.
5. Credentials refresh automatically before expiry using the SSO refresh token; when the SSO session itself expires, the status bar turns to "Sign in again" and the agent pauses with a clear message instead of failing mid-task.

**Where it runs** *(my call)*: the agent runs in a sidecar server process (the bundled CLI binary started by `packages/desktop/src/main/service/background-service.ts`), which can outlive the window. So:
- The sign-in UI and browser hand-off live in the desktop app; the **server owns the SSO session**: it holds the access/refresh tokens in memory, refreshes role credentials before expiry, and keeps doing so while the window is closed, until the SSO session itself expires.
- At rest, the desktop app stores the SSO tokens encrypted with Electron `safeStorage` in Krnl's data folder and hands them to the server over the existing app↔server connection at startup/sign-in. A headless server with no window to hand them over simply reports "signed out".
- New plumbing: today the Bedrock provider only accepts static `credentials` from config (`packages/ai/src/providers/amazon-bedrock.ts:53`); the per-request `CredentialSource` in `bedrock-auth.ts` is not reachable from core config. Add a Krnl credential service in the server that the Bedrock provider resolves per request.

**Storage**: Krnl keeps its own SSO token cache and selection in its own data folder. It does **not** write to `~/.aws/config` or `~/.aws/sso/cache`.

**Fallback**: the existing "use AWS profile / default chain" path stays available, so profiles set up with the AWS CLI keep working.

**Model list**: after sign-in, list the Bedrock models / inference profiles available in that region for that role, and show them in the model picker.

**Model picker** (added 2026-12-07, approved from mockup) — replaces OpenCode's model select dialog (`packages/app/src/providers/models/select-dialog.tsx` and friends), opened with `Ctrl M` or from the status bar:
- **Data:** OpenCode's bundled models.dev catalog already carries, per model, `reasoning` (supported + effort options), `tool_call`, `modalities` (image/pdf input), context and output limits, cost and release date (`packages/core/src/models-dev/v1.ts`). Krnl joins this with what Bedrock reports for the signed-in role and region (foundation models and inference profiles). Where the role's access to a model can't be determined, show it as "unknown access" rather than guessing.
- **Search:** fuzzy and typo-tolerant over model name, family, provider and model ID, with matched characters highlighted.
- **Filters** (toggle chips, combinable): Thinking, Tools, Vision, Context ≥ 200k, maximum input price, provider, "Available to me". The Thinking filter matches any model with reasoning support; each row shows which kind (effort levels, budget, or on/off).
- **Sort:** best match (default), newest, cheapest, largest context.
- **Groups:** pinned & recent, available to you, not enabled for your role (greyed, with the reason and region, never hidden).
- **Side panel** for the highlighted model: full details, the user's spend on it this week (from OpenCode's existing per-message usage/cost), thinking-effort selector (only the levels that model supports), and "use for": chat / sub-agents / notes.
- Fully keyboard driven: arrows, Enter selects, Tab moves between filters, `Ctrl P` pins.
- The model list refreshes on sign-in and on region/role change.

### 7.4 Code graph + notes memory
**Index**
- Parser: `web-tree-sitter` (WASM) with grammars for TypeScript/JavaScript, Python, Go, Rust, Java and C# first.
- Graph nodes: project, folder, file, module, class, interface, type, function, method, route (where detectable), test.
- Edges: `contains`, `imports`, `calls`, `inherits`, `implements`, `uses_type`, `tests`. Each edge has `confidence`: `exact` (resolved by a language server) or `candidate` (name-based resolution).
- Where a language server for that file is running (§7.5), upgrade candidate edges to exact lazily, on query. Because the language-server manager is built in part 5, part 4 ships with tree-sitter (candidate) resolution only and gains exact resolution when part 5 lands.
- Storage: one SQLite file per project in Krnl's data folder (never inside the repo). Tables for files (path, content hash, language, indexed time), nodes (kind, name, qualified name, file, line range, signature), edges, and notes; FTS5 over symbol names and note text.
- Freshness: file watcher + content hash re-parses only changed files; the agent's own `edit`/`patch` tools trigger an immediate re-index of the touched file. Initial index runs in the background with progress in the status bar; the agent falls back to grep until it is ready.
- Respects `.gitignore`; skips vendored, generated and binary files.

**Agent tools** (compact text output, every result carries `file:line`):
- `code_find` — find symbols by name / fuzzy name / kind.
- `code_callers` / `code_callees` — one or more hops.
- `code_impact` — what depends on a symbol or file, including tests.
- `code_outline` — the symbols in a file with line ranges, no bodies.
- `code_snippet` — the exact source lines of one symbol.
- `code_map` — ranked overview of the project within a token budget.
- `note_add`, `note_search` — see below.

`grep`, `glob` and `read` stay. The system prompt tells the agent: use the graph to locate, `code_snippet` to read, grep for literal strings / rare known identifiers / non-code files.

**Session start**: inject a compact project map (default ~1,500 tokens) ranked with personalised PageRank over the file graph, as Aider's repo map does, biased toward files mentioned in the conversation.

**Notes**
- A note is short text attached to a symbol, a file, or the whole project, with the session it came from and timestamps.
- The agent adds notes when it learns a decision, gotcha or user preference; the user can view, edit and delete them in a Notes panel.
- When the agent reads or edits a symbol/file, its notes are appended to the tool result.
- If the code a note is attached to changes substantially or is deleted, the note is marked "possibly stale".
- OpenCode's existing home-memory folder stays for cross-project personal notes.

**Eval (built in from the start)**: a small harness with a fixed question set (where is X defined, who calls X, what breaks if X changes, where is behaviour Y handled) over real repos, recording tokens, tool calls and correctness for graph-enabled vs grep-only runs. Goal in §2. *(my calls)*
- Repos: OpenCode itself (large TypeScript), one mid-size public Python repo and one Go repo, plus one of the owner's own projects when they choose to add it.
- ~10 questions per repo with hand-written expected answers as `file:line` sets; scored automatically by overlap with the expected set (no LLM judge).
- Runs are on demand, not in CI; a run should cost no more than a few US dollars of Bedrock usage on a small model.
- The ≥3× target is **recorded, not a gate**: missing it opens a tuning task on part 4 but does not block part 5.
- Core has no file watcher today (the same TODOs mention it); part 4 builds one.

**One graph per project** (added 2026-12-07, owner requirement): every project gets its own graph database file, keyed by OpenCode's existing project identity, so graphs and notes never mix between projects. Opening a project starts (or resumes) indexing that project only; switching projects switches graphs. Deleting a project from Krnl offers to delete its graph and notes. The agent's graph tools only ever query the current session's project.

**Memory Graph viewer** (added 2026-12-07, approved from mockup), opened with `Ctrl G` or from the sidebar:
- **Header:** project switcher (shows that project's own graph), tabs **Graph · Notes · Architecture · Index health**, and live stats (symbols, links, last indexed, freshness).
- **Graph tab:** WebGL graph rendering (sigma.js + graphology, MIT) with the force layout computed off the main thread, so large projects stay smooth. Default view is the neighbourhood of a focused item (depth 1/2/3/all); zoomed out, nodes collapse into folder clusters instead of drawing thousands of dots. Breadcrumb trail, zoom controls, minimap. Node colour by kind (file, class/type, function, route, test, note); exact links solid, guessed links dashed; the path to the focused item highlighted in the accent colour.
- **Filters:** search box (symbols, files, notes), toggles per node kind with counts, toggles per link kind (calls, imports, inherits/implements, tests), depth, and highlights "touched by agent today" / "stale notes only".
- **Inspector** for the selected node: kind, name, `file:line` range, callers, callees, impact (files / routes / tests), tests covering it, last change; its notes, with author (agent or you), source session and date, stale notes flagged. Actions: **Open in editor**, **Ask agent** (starts a chat about this symbol), **Show impact**, **+ Note**.
- **Notes tab:** all notes of the project as a searchable, editable list (filter by stale / by author / by file).
- **Architecture tab:** the same ranked overview the agent gets at session start (`code_map`), shown as folders and their main dependencies.
- **Index health tab:** languages indexed, files skipped and why, parse errors, whether exact (language-server) links are on, re-index button.
- **Footer:** how many graph queries the agent made this session and an estimate of tokens saved compared with grep, from the same counters the eval uses.

### 7.5 Code editor with language autocomplete
- CodeMirror 6 editor opened from the file tree, from `file:line` links in chat and tool results, and from find-references / go-to-definition.
- Tabs, dirty markers, save / save-all, syntax highlighting, in-file search, multi-cursor, vim mode toggle (`@replit/codemirror-vim`), Kernel theme.
- Language features via `@codemirror/lsp-client`: completion, hover, signature help, go-to-definition, find references, diagnostics.
- **One set of language servers** per project, run by a new Krnl **language-server manager** in the core/server process (OpenCode has none today, §4). It starts servers on demand per language using the existing `Config.LSP` settings shape, and serves three clients: the editor (via `@codemirror/lsp-client` over the app↔server connection), the code graph (exact edge resolution), and the agent's `edit`/`write` tools (diagnostics after an edit — filling OpenCode's existing TODOs). The language server binaries themselves (typescript-language-server, pyright, gopls, rust-analyzer, …) are found on PATH or installed on first use; bundling vs downloading is the builder's call.
- **Agent vs user edits**: if the agent edits a file that's open and unchanged, the buffer reloads in place; if the user has unsaved changes, Krnl shows the agent's change as a diff to merge rather than overwriting either side.

## 8. Left to the builder
- Exact OpenCode tag to fork from.
- Folder/package layout for new Krnl code, provided it is kept separate enough for upstream merges.
- Final app ID, protocol scheme and data-folder names.
- Panel layout details beyond the mockup.
- Which tree-sitter grammars beyond the first six, and graph schema details.
- How language servers are shared between editor, graph and agent.
- Token budgets and ranking tweaks for `code_map`.

## 9. Sources
- OpenCode: https://github.com/anomalyco/opencode · providers docs https://docs.opencode.ai/docs/providers · Electron move https://dev.to/brendonovich/moving-opencode-desktop-to-electron-4hip · Bedrock SSO hang report https://gh.hhj520.top/anomalyco/opencode/issues/30858
- Codebase-Memory paper: https://arxiv.org/abs/2603.27277
- Code graph vs grep (37 repos): https://dev.to/luqueee__/i-benchmarked-a-code-graph-against-grep-across-37-repositories-1n26
- Embeddings vs grep: https://arxiv.org/pdf/2611.20455
- Aider repo map: https://deepwiki.com/Aider-AI/aider/4.1-repository-mapping
- Zed license: https://en.wikipedia.org/wiki/Zed_(text_editor)
- KRNL trademark filings: https://trademark.justia.com/977/15/krnl-97715738.html · https://trademarks.justia.com/981/86/krnl-98186050.html
