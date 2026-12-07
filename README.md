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
