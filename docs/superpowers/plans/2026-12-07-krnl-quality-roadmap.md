# Krnl coding-quality roadmap

**Spec:** `docs/superpowers/specs/2026-12-07-krnl-coding-quality-research.md` (the research report; its "Prioritized recommendations" table is numbered #1–#15 below).

The report's recommendations touch six independent subsystems. Each gets its own plan, and each plan ships working, tested software on its own. They are ordered by evidence strength divided by build cost. Only plan 1 is written in detail; write the next one when plan 1 has shipped, so it can build on what plan 1 actually produced.

| Plan | Covers | Depends on | Status |
|---|---|---|---|
| 1. Hooks and the check loop | #1 declarative `hooks` in `krnl.json`; #2 lint/typecheck/test commands after edits and before "done", affected tests via the code graph; #11 a `security` check slot | — | Written: `2026-12-07-krnl-quality-1-hooks-checks.md` |
| 2. Wider language-server feedback | #3 warnings when configured, breakage in callers of an edited symbol, an agent-callable `lsp` tool (definition, references, hover, workspace diagnostics); #4 Java (jdtls), C# (csharp-ls), C/C++ (clangd) server definitions with install hints | — | Not written |
| 3. Review and debug workflows | #6 `/review` rebuilt as one reviewer per `.krnl/checks/*.md` run through Code Mode `agent()`, a verifier using `code_callers`/`code_impact`, P0/P1 threshold, accepted findings saved with `note_add`; #5 reproduce-first bug-fix agent and Debug mode (marker-tagged logging, removed automatically) | 1 (uses the check runner to confirm red → green) | Not written |
| 4. Dependency gate | #7 check every new import or manifest entry against its registry (exists, age, downloads, typosquat distance) before install | 1 (runs as a `before_tool` hook on install commands and an `after_edit` hook on manifests) | Not written |
| 5. Bundled skills, MCP defaults and `/init` | #8 bundle superpowers `systematic-debugging`, `test-driven-development`, `verification-before-completion`, addyosmani `security-and-hardening`, `code-simplification`, Vercel `react-best-practices` (MIT, keep notices); #9 Context7, DeepWiki, Microsoft Learn on by default over remote HTTP; #10 opt-in presets (GitHub read-only, Chrome DevTools slim / Playwright, Sentry, Snyk, DB Toolbox); #12 `/init` writes a minimal AGENTS.md and warns when long; #14 Trail of Bits skills and Serena as on-demand installs only | — | Not written. Verify the licenses of Context7, Microsoft Learn, Playwright and Chrome DevTools MCP before bundling |
| 6. Plan-mode shell gap | #13 deny or ask for file-changing shell commands while the Plan agent is selected | — | Not written. Confirm the gap at runtime first |

**Avoid (#15), in every plan:** the reference Filesystem, Git, Fetch, Memory and Sequential Thinking MCP servers; archived Anthropic reference servers; Smithery URLs; more than one overlapping methodology skill pack; self-generated skills that are not tested first.

**Rule for every plan (from the report):** A/B-test each bundled skill and each default-on hook on Krnl's own task set before turning it on by default.
