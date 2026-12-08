# Krnl

An AI coding agent for Windows, with a built-in code editor, language servers, a per-project memory graph and Amazon Bedrock sign-in through AWS SSO.

Website: https://krnl-code.vercel.app/

## Features

- **Kernel look**: a dark, quiet interface in JetBrains Mono, fully usable from the keyboard.
- **Amazon Bedrock with AWS SSO**: sign in from inside Krnl. Krnl keeps its own session and never writes `~/.aws/config` or `~/.aws/sso/cache`.
- **Model picker** (Ctrl+M): search models by name and filter by thinking, tools, vision, context size and price.
- **Memory Graph** (Ctrl+G): a code graph and notes for each project, stored in Krnl's data folder, never in your repo, and never mixed between projects.
- **Code editor** (Ctrl+E): tabs, quick open (Ctrl+P), vim mode, disk-conflict merge view, and language-server completion, hover, diagnostics, go to definition (F12) and references (Shift+F12).
- **Agent diagnostics**: after the agent edits a file, language-server errors are reported back to it.

## Language servers

Krnl runs language servers it finds on your PATH or in the project's `node_modules/.bin`:

| Language | Server | Install |
| --- | --- | --- |
| TypeScript / JavaScript | typescript-language-server | `npm i -g typescript-language-server typescript` |
| Python | pyright-langserver | `npm i -g pyright` |
| Go | gopls | `go install golang.org/x/tools/gopls@latest` |
| Rust | rust-analyzer | `rustup component add rust-analyzer` |

## Hooks and checks

Make the agent pass your project's checks before it finishes. Add to `krnl.json`:

```json
{
  "checks": { "lint": "npx oxlint $FILES", "typecheck": "npx tsc --noEmit", "test": "bun test $TESTS" },
  "hooks": { "before_tool": [{ "command": "node scripts/guard.js", "tools": ["shell"] }] }
}
```

- `lint` runs after every edit; its findings are added to the edit's result.
- Before the agent finishes a turn that edited files, `lint`, `typecheck`, `test` and `security` run. If any fail, the agent is told what failed and keeps working, for up to `retries` rounds (default 3) per message you send.
- `"checks": "auto"` reads them from `package.json` scripts, `pyproject.toml` (ruff, mypy or pyright, pytest), `Cargo.toml` or `go.mod`.
- `hooks.before_tool` runs before matching tool calls (`*` wildcard); exit code **2** rejects the call with the command's output. `hooks.after_edit` (optionally filtered by `extensions`) and `hooks.before_done` run like checks.
- Commands run through your configured shell (PowerShell, cmd or Git Bash), with each path quoted for that shell. Timeouts: `timeout_ms`, 120 s for checks and 30 s for hooks by default. The agent sees at most 60 lines of output: the first few and the last ones, where test runners print failures.
- A `lint` without `$FILES` checks the whole project, so it runs only before the agent finishes, not after every edit.

| Token or variable | Meaning |
| --- | --- |
| `$FILE` | The edited file (`after_edit` hooks) |
| `$FILES` | The files edited in this turn |
| `$TESTS` | Test files the code graph links to the edited files; the test check is skipped when there are none |
| `KRNL_TOOL`, `KRNL_TOOL_INPUT` | The tool name and its input as JSON (`before_tool`) |
| `KRNL_FILE`, `KRNL_SESSION_ID`, `KRNL_PROJECT_DIR` | The edited file, the session, the project folder |

## App preview

The agent can start your app, open it in Krnl's browser beside the conversation, and look at it.

```json
{
  "preview": {
    "servers": [{ "name": "web", "command": "bun run dev", "port": 5173 }],
    "check": true
  }
}
```

- `preview_start` starts a server (or reuses it), waits until its port answers (up to 60 s), and opens it in a tab. With no `name`, it uses the first configured server, else the project's `dev` (or `start`) script. Before Krnl spawns a server, its command is checked exactly like a shell call from the same agent (each subcommand against the `shell` rules, its folder against `external_directory`); reusing a running server runs nothing. Without `preview.servers`, Krnl will not use a port another program already holds, since it cannot tell whether that is your app.
- `preview_list`, `preview_logs` (last 100 lines by default, at most 500) and `preview_stop` manage servers. A server that was already running when Krnl looked is used but never stopped.
- Servers belong to the project, are shared between sessions, and keep the project open while they run. They stop when Krnl quits or the project closes; one that exits on its own drops out of `preview_list`.
- After the agent changes UI files (`.tsx .jsx .css .scss .sass .less .html .vue .svelte .astro`), Krnl reloads its preview before the agent finishes and sends back any console errors, for up to 3 rounds per message. `"check": false` turns this off.
- Each server also takes `url` (the page to open; `http://localhost:<port>` by default) and `cwd` (relative to the project).

Without `preview.servers`, Krnl reads the port from `--port N` or `-p N` in the script, else from the tool it starts:

| Script runs | Port |
| --- | --- |
| `vite`, `remix vite`, `svelte-kit` | 5173 |
| `next`, `nuxt`, `react-scripts` | 3000 |
| `astro` | 4321 |
| `ng serve` | 4200 |
| `webpack serve` | 8080 |
| anything else | 3000 |

## Development

Requires [Bun](https://bun.sh) 1.4.4.

```powershell
bun install
bun run dev:desktop
```

Build the Windows app:

```powershell
bun run --cwd packages/desktop build
bun run --cwd packages/desktop pack
```

## License

MIT. Krnl is based on OpenCode; see [NOTICE](NOTICE) and [LICENSE](LICENSE).
