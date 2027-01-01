@AGENTS.md

# Plugsmith — Claude Code operating rules

> Forged as a meta-harness. One repo = one owned artifact (src/builder.ts) + its eval.
> See `identity/SOUL.md` for who plugsmith is.

## The Four Things (Karpathy — before/during ANY code change)

1. **Think before coding** — state assumptions; surface tradeoffs; present options.
2. **Simplicity first** — minimum code; nothing speculative; no single-use abstractions.
3. **Surgical changes** — touch only what the task requires; delete nothing unrelated; match style.
4. **Goal-driven** — a `verify:` per step; loop until verified, not until it compiles.

The task steps, the verify command and the commit prefixes are under "Operating protocol" in AGENTS.md, imported above.
Commits also carry a Co-Authored-By trailer.

## In this repository

- **Ground truth:** `pnpm eval` compares plugsmith's verdicts with `claude plugin validate` whenever `claude` is
  on PATH; on a disagreement, fix plugsmith. The one exception: if Claude Code's own verdict differs between machines, follow the documented rule and set `claude_check` to `skip` with a `claude_check_reason` in the case. A new rule needs a case in `evals/golden.json`.
- **Hooks:** `.claude/settings.json` runs `hooks/plugin-guard.mjs` after every Write or Edit of a plugin file;
  the Bash logger needs `dist/` (run `pnpm build`).
- **MCP:** the root `.mcp.json` starts the published server through `npx` (safe for anyone who installs the
  plugin). To use this checkout's own build instead, run `claude --mcp-config .mcp.dev.json --strict-mcp-config`
  (without the last flag both servers run).
- **Dogfood:** plugsmith's own `.claude-plugin/` is written by plugsmith: `node dist/src/cli.js . --force`.
- **E2B:** `plugsmith validate --sandbox=e2b` reads `E2B_API_KEY` from the environment. Never print it. `pnpm test` skips the live clean-room test unless `PLUGSMITH_LIVE_E2B=1` is also set, since each run boots a paid sandbox.

## Reuse (don't rebuild)

- Armory catalog schema — the manifest.json inventory is designed to feed Armory
