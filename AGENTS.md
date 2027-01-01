# AGENTS.md — Plugsmith Agent Handbook

> How any coding agent uses and works on plugsmith. This is the one source; `CLAUDE.md` and `GEMINI.md` point here.

## What it does

Plugsmith owns the **plugins** part of an agent's harness. It scans any repository's skills, agents, commands,
hooks and `.mcp.json` and writes the two files Claude Code reads: `.claude-plugin/plugin.json` and a one-plugin
`.claude-plugin/marketplace.json`, so the repo installs with `/plugin marketplace add <owner>/<repo>` and
`/plugin install <name>@<name>`. It checks the result the way `claude plugin validate` does (its eval must match
Claude Code on every golden case except those marked `claude_check: skip`), and can prove it in a clean E2B microVM that sees only the files git tracks.

## Tools and how to call them

| Surface | Call | What it returns |
| ------- | ---- | --------------- |
| CLI | `npx -y -p github:naman10parikh/plugsmith plugsmith <repo> [--dry] [--force]` | Writes plugin.json, marketplace.json and the manifest.json inventory; without `--force` it replaces only its own inventory |
| CLI | `plugsmith validate <repo> [--claude] [--sandbox=e2b]` | Errors and warnings; `--claude` adds Claude Code's own verdict, `--sandbox=e2b` a clean-room run |
| CLI | `plugsmith recall "<query>"` | The best matching sections of plugsmith's memory, skills and personas |
| MCP | `plugsmith-mcp` tools `build_plugin`, `validate_plugin`, `validate_manifest` | The same over JSON-RPC on stdio; an argument it does not know is refused |
| Skills | `skills/build-plugin`, `skills/validate-plugin`, `skills/plugin-doctor` | Build, check, diagnose |
| Sub-agents | `.claude/agents/manifest-reviewer.md`, `.claude/agents/plugin-packager.md` | A reviewer that reports; a packager that fixes and proves |
| Hook | `hooks/plugin-guard.mjs` (PostToolUse on Write, Edit, MultiEdit) | Tells the agent when an edited plugin file would not load. Without `dist/` (a plugin install, or before `pnpm build`) it sees only broken JSON: run `plugsmith validate` |

`--sandbox=e2b` needs `E2B_API_KEY` in the environment and the optional `e2b` package (installed with plugsmith).

## Repository structure

```
identity/        SOUL, BRAND, HEARTBEAT, MEMORY, LEARNINGS
src/
  builder.ts     THE owned artifact: scan + emit (no LLM, no network)
  claude.ts      plugin.json and marketplace.json in Claude Code's shape; name rules
  validate.ts    the check, mirroring `claude plugin validate`
  sandbox.ts     the E2B clean room
  recall.ts      memory search
  types.ts       shared types (the inventory)
  cli.ts         plugsmith <repo> | validate | recall
  mcp-server.ts  plugsmith-mcp
  run-log.ts     logs/build-runs.jsonl
skills/          the three skills          .claude/agents/   the two personas
hooks/           plugin-guard.mjs and hooks.json (the plugin's hooks)
tests/           vitest suites             evals/   golden.json + run.mjs (agrees with claude plugin validate)
fixtures/        energy-fixture, a minimal harness repo
scripts/         mcp-smoke.mjs, field-drift.mjs (the nightly check against Claude Code's docs)
dsip.json        the self-improvement contract
```

## Operating protocol

1. **Claim a TODO** before starting (`in_progress` + owner) in the maintainer's work queue (kept outside the public repository). If you were not given the queue, skip this step and do not create one.
2. **State your assumptions** before writing any code (Karpathy Principle 1).
3. **Minimum diff** — touch only what the task requires. No speculative additions.
4. **Verify:** `pnpm build && pnpm test && pnpm eval && node scripts/mcp-smoke.mjs` (run `pnpm install` first in a fresh checkout). Any failure blocks the commit.
   - Build first: `pnpm test` runs `src/`, but the eval, the MCP smoke test and the CLI run `dist/`, so an old build gives an old answer.
   - Without `claude` on PATH, `pnpm eval` can pass on plugsmith's own check alone. Set `PLUGSMITH_REQUIRE_CLAUDE=1` to make it fail instead, as CI does.
5. **Report evidence** (test output or artifact path), and close the TODO if you have the queue.
6. Conventional commit: `feat(builder):`, `feat(cli):`, `feat(types):`, `fix:`, `docs:`, `test:`.

## Harness surfaces scanned

| Surface | Path pattern | Where it lands in plugin.json |
|---|---|---|
| Skills | `skills/*/SKILL.md`, `.claude/skills/*/SKILL.md` | `skills/` loads by default; `.claude/skills/` is added under `skills` |
| Agents | `.claude/agents/*.md`, `agents/*.md` | listed one by one under `agents` (it replaces `agents/`, which alone needs no key) |
| Commands | `.claude/commands/*.md`, `commands/` | under `commands` (it replaces `commands/`, which alone needs no key) |
| Hooks | `hooks/hooks.json` | loads by default; warned when hooks live only in `.claude/settings.json` |
| MCP servers | `.mcp.json` | loads by default; warned when a server runs a relative path or has an `env` block. Look for secrets in `headers` and `args` yourself |

`manifest.json` lists every surface in this table, plus the scripts in `hooks/`. The "No harness surfaces found" warning means
the scan found none of them.

## What plugsmith is NOT

- Not a runtime (doesn't execute plugins).
- Not a registry (doesn't host or index plugins — that's Armory).
- Not an installer (Claude Code's `/plugin` installs).
- Not a self-improver (doesn't evolve itself — that's Darwin).

## What not to do

- Do not delete a folder you did not make. Put scratch files in a new folder from `mktemp -d`, because other sessions share `$TMPDIR`.
- Do not overwrite a hand-written `plugin.json` or `marketplace.json` without the owner's yes (`--force`).
- Do not write absolute or home-folder paths into any emitted file; every path is `./`-relative.
- Do not publish, push or create repositories on anyone's behalf.
- Do not print or commit keys; E2B reads `E2B_API_KEY` from the environment only.

## Where the harness is

- `.claude/settings.json` wires the hooks: `hooks/plugin-guard.mjs`, the build-run logger, and two guards in `.claude/hooks/`.
- In Claude Code only, `block-dangerous-commands.cjs` refuses common destructive shell commands and `protect-secrets.cjs` refuses common ways to reach secret files.
  They match patterns and miss some cases (a plain `git push`, `rm -rf src`, `git checkout .`, a script that reads `.env`). The rules above still apply when a guard stays silent.
  After changing either, run `node --test .claude/hooks/check-guards.mjs`.
- `.claude/agents/` holds the two sub-agents and `skills/` the three skills. Both also ship in the plugin.
