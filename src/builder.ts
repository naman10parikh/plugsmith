/**
 * plugsmith/src/builder.ts
 *
 * THE core owned artifact — scans a repo's harness surfaces and emits, into <repoRoot>/.claude-plugin/:
 *   plugin.json       the manifest Claude Code reads (derived in claude.ts)
 *   marketplace.json  a one-plugin marketplace, so `/plugin marketplace add <owner>/<repo>` works
 *   manifest.json     plugsmith's inventory of every surface, for catalogs (Claude Code ignores it)
 * An existing plugin.json or marketplace.json, and a manifest.json that plugsmith did not write, is kept unless `force` is set.
 *
 * No LLM calls, no network. Paths in the output are relative to the repo, never absolute.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type {
  PluginManifest,
  MarketplaceEntry,
  PluginSkill,
  PluginCommand,
  PluginAgent,
  PluginHook,
  PluginMcp,
} from "./types.js";
import { logBuildRun } from "./run-log.js";
import { deriveClaudeFiles, isFile, readJson, type ClaudeMarketplaceJson, type ClaudePluginJson } from "./claude.js";

/** A repo-relative path with the `./` prefix Claude Code expects. */
function rel(root: string, abs: string): string {
  return "./" + path.relative(root, abs).split(path.sep).join("/");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Read first non-empty line from a file, or "" if the file doesn't exist. */
function firstLine(filePath: string): string {
  try {
    const content = fs.readFileSync(filePath, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.replace(/^#+\s*/, "").trim();
      if (trimmed.length > 0) return trimmed;
    }
    return "";
  } catch {
    return "";
  }
}

/** Extract the description of a skill, command or agent: the frontmatter `description`, else a line starting with `>`, else the first line. */
function extractSkillDescription(skillMd: string): string {
  try {
    const content = fs.readFileSync(skillMd, "utf-8").replace(/^\u{FEFF}/u, "");
    const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
    const described = frontmatter.match(/^description:[ \t]*([^\s>|].*)$/m)?.[1]?.trim().replace(/^(["'])(.*)\1$/, "$2");
    if (described) return described;
    // A YAML block value (`description: >` or `|`): the indented lines below it, joined
    const block = frontmatter.match(/^description:[ \t]*[>|][-+0-9]*[ \t]*((?:\r?\n(?:[ \t]+.*)?)*)/m)?.[1]?.replace(/\s+/g, " ").trim();
    if (block) return block;
    const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---/, "");
    for (const line of body.split("\n")) {
      const m = line.match(/^>\s*(.+)/);
      if (m?.[1]) return m[1].trim();
    }
    // Fallback: first non-heading non-empty line
    for (const line of body.split("\n")) {
      const trimmed = line.replace(/^#+\s*/, "").trim();
      if (trimmed.length > 0 && !trimmed.startsWith("#")) return trimmed;
    }
    return "";
  } catch {
    return "";
  }
}

/**
 * Extract trigger keywords from SKILL.md.
 * Looks for a "Triggers:" or "trigger:" section or inline trigger: lines.
 */
function extractTriggers(skillMd: string): string[] {
  const triggers: string[] = [];
  try {
    const content = fs.readFileSync(skillMd, "utf-8");
    for (const line of content.split("\n")) {
      const lower = line.toLowerCase();
      // Pattern: "- trigger: foo, bar" or "trigger: foo, bar"
      const m = lower.match(/triggers?:\s*(.+)/);
      if (m?.[1]) {
        triggers.push(
          ...m[1]
            .split(/[,;|]/)
            .map((t) => t.trim())
            .filter((t) => t.length > 0 && t.length < 60),
        );
      }
    }
  } catch {
    // Intentionally silent: no SKILL.md is normal for older skills
  }
  return [...new Set(triggers)];
}

/** Map a hook filename to its type. */
function inferHookType(name: string): PluginHook["type"] {
  const lower = name.toLowerCase();
  if (lower.includes("pre-compact")) return "pre-compact";
  if (lower.includes("post-compact")) return "post-compact";
  if (lower.includes("pre-commit")) return "pre-commit";
  if (lower.includes("post-commit")) return "post-commit";
  if (lower.includes("session-start") || lower.includes("sessionstart")) return "session-start";
  if (lower.includes("session-stop") || lower.includes("stop")) return "session-stop";
  return "unknown";
}

// ---------------------------------------------------------------------------
// Scanners (each returns discovered items + optional warnings)
// ---------------------------------------------------------------------------

function scanSkills(
  repoRoot: string,
  warnings: string[],
): PluginSkill[] {
  return [path.join(repoRoot, "skills"), path.join(repoRoot, ".claude", "skills")].flatMap((dir) =>
    scanSkillDir(repoRoot, dir, warnings),
  );
}

function scanSkillDir(
  repoRoot: string,
  skillsDir: string,
  warnings: string[],
): PluginSkill[] {
  if (!fs.existsSync(skillsDir)) return [];

  const skills: PluginSkill[] = [];
  let entries: string[];
  try {
    entries = fs.readdirSync(skillsDir);
  } catch {
    warnings.push(`Could not read ${rel(repoRoot, skillsDir)} — permission denied`);
    return [];
  }

  for (const entry of entries) {
    const skillPath = path.join(skillsDir, entry);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(skillPath);
    } catch {
      continue;
    }

    if (!stat.isDirectory()) continue;

    // Look for SKILL.md or README.md
    const skillMd =
      fs.existsSync(path.join(skillPath, "SKILL.md"))
        ? path.join(skillPath, "SKILL.md")
        : fs.existsSync(path.join(skillPath, "README.md"))
          ? path.join(skillPath, "README.md")
          : null;

    const description = skillMd ? extractSkillDescription(skillMd) : "";
    const triggers = skillMd ? extractTriggers(skillMd) : [];

    if (!skillMd) continue; // a folder with neither SKILL.md nor README.md is not a skill

    skills.push({
      name: entry,
      path: rel(repoRoot, skillPath),
      description,
      triggers,
    });
  }

  return skills;
}

/** Commands and agents are both .md files directly inside a folder, at the root or under .claude/. */
function scanMarkdown(
  repoRoot: string,
  folder: "commands" | "agents",
  warnings: string[],
): Array<PluginCommand | PluginAgent> {
  const found: Array<PluginCommand | PluginAgent> = [];
  for (const dir of [path.join(repoRoot, ".claude", folder), path.join(repoRoot, folder)]) {
    if (!fs.existsSync(dir)) continue;
    let entries: string[];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      warnings.push(`Could not read ${rel(repoRoot, dir)}: permission denied`);
      continue;
    }

    for (const entry of entries) {
      if (!entry.endsWith(".md")) continue;
      const file = path.join(dir, entry);
      if (!isFile(file)) {
        warnings.push(`${rel(repoRoot, file)} is not a file (a link that leads nowhere?), so it is left out`);
        continue;
      }
      found.push({ name: entry.replace(/\.md$/, ""), path: rel(repoRoot, file), description: extractSkillDescription(file) });
    }
  }

  return found;
}

function scanHooks(
  repoRoot: string,
  _warnings: string[],
): PluginHook[] {
  const hooksDir = path.join(repoRoot, "hooks");
  if (!fs.existsSync(hooksDir)) return [];

  const hooks: PluginHook[] = [];
  let entries: string[];
  try {
    entries = fs.readdirSync(hooksDir);
  } catch {
    return [];
  }

  for (const entry of entries) {
    if (entry !== "hooks.json" && !/\.(sh|js|mjs|cjs|ts)$/.test(entry)) continue;
    const hookPath = path.join(hooksDir, entry);
    hooks.push({
      name: entry,
      path: rel(repoRoot, hookPath),
      type: inferHookType(entry),
    });
  }

  return hooks;
}

const SECRET_NAME = /key|token|secret|pass|pwd|auth|bearer|cred(?:s|ential)|cookie|signature|(?<![a-z])(?:pat|sig)(?![a-z])/i;
// A password or token in an address (`//ada:pw@host`, `//token@host`), or a value with the look of a known key
const SECRET_VALUE = /\/\/(?:[^\s@/:$]+|[^\s@/:]*:[^\s@/$][^\s@/]*)@|\bBearer\s+[^\s$"']|\b(?:sk-[\w-]{16,}|[sr]k_(?:live|test)_\w+|gh[pousr]_\w+|github_pat_\w+|xox[a-z]-\w+|AKIA\w{12,}|eyJ[\w-]{10,})/i;
// A key with no name beside it, as in the path of an address: 20 or more letters and digits mixed, or a UUID. A digest or a commit is none
const KEY_SHAPE = /(?<![a-z0-9#@]|sha256:)(?=[a-z]*\d)(?=\d*[a-z])[a-z0-9]{20,}|(?<![\w-])[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\w-])/i;
// Nothing but `${VAR}` references (written `$` below), alone or after a scheme such as `Bearer`
const ONLY_REFERENCES = /^(?:Bearer|Basic|token)?[\s$]*$/i;
// Anywhere in the text: a home folder
const HOME_PATH = /(?:^|[^\w.])(?:~|\/Users|\/home)\//;
// Anywhere in the text: an absolute path (but not a Windows switch such as `/c`), `~name/`, a Windows drive or a share
const ABSOLUTE_PATH = /(?:^|:-|(?:^|\s)-[A-Za-z]|[\s"'`=:,;|&(<>{[])(?:\/(?![A-Za-z](?:\s|$)|dev\/null)|~[\w.-]*[\\/]|[A-Za-z]:[\\/]|\\{2,}[\w.-])/;
const URL_SCHEME = /(?<![\w+.-])(?!file:)[\w+.-]{2,}:\/\/(?!\/)/gi;

/** Whether a text holds a name and password before an `@`, as in `ada:pw@tcp(host)`; `image:tag@sha256:...` is none. Read piece by piece, so a long text stays quick. */
function namesPassword(text: string): boolean {
  const parts = text.split(/(?<=[\s@/])/);
  return parts.some((part, i) =>
    part.endsWith("@") && !parts[i + 1]?.startsWith("sha256:") && /(?<![\w./:-])[\w.-]+:[^\s@/$]/.test((parts[i - 1]?.slice(-1) ?? "") + part));
}

/** A text with its percent-encoding undone, as a server reads it; a piece that is no UTF-8 stays. */
function decoded(text: string): string {
  return text.replace(/(?:%[0-9a-f]{2})+/gi, (codes) => {
    try {
      return decodeURIComponent(codes);
    } catch {
      return codes; // Intentionally silent: not percent-encoded text
    }
  });
}

/** Whether a secret's name is given a literal value anywhere in the text: `name=value`, `name: value`, `"name":"value"`, `--name value` or `${NAME:-value}`. */
function givesSecret(text: string): boolean {
  const pairs = text.matchAll(/(?<![\w./@-])([\w.-]+)([\\"']*(?:\s*:-?\s*|\s+=\s*|=)|\s+)[\\"'[]*(?:(?:Bearer|Basic|token)\s+)?(?=([^\s\\"'$&;,{}[\]]{1,8}))/gi);
  return [...pairs].some(([, name = "", between = "", value = ""]) =>
    SECRET_NAME.test(name) && (between.trim() !== "" || (name.startsWith("-") && !value.startsWith("-"))) && !ONLY_REFERENCES.test(value));
}

/**
 * An MCP command or argument as it may appear in a public file: a path inside the repo becomes `./`-relative, any
 * other absolute path and any value that looks like a secret is replaced. `${VAR}` references are kept.
 */
function publicArg(repoRoot: string, arg: string, previous = ""): string {
  const text = arg.replace(/\$\{\w+\}/g, "$"); // `${VAR:-default}` stays: the default may be a secret
  // What follows a flag such as `--api-key` is all value, also when it holds a `=` (as base64 does) or a `:`
  const isFlag = /^(?:-[a-z]*|-[A-Z]|--[a-z][a-z0-9-]*)(?:=|$)/.test(arg); // a key may start with `-` too
  if (/^-[^=]*$/.test(previous) && SECRET_NAME.test(previous) && !isFlag && !ONLY_REFERENCES.test(text)) return "<redacted>";
  if (/^(?:-u|--user(?:name)?)$/.test(previous) && /^[^\s:/]+:(?!\d+$)[^\s$]/.test(text)) return "<redacted>"; // `-u ada:password`, but not `-u 1000:1000`
  // `--flag=value`, `NAME=value` or `Header: value`, but not a URL's scheme or a Windows drive
  const [, label = "", value = arg] = arg.match(/^(-{0,2}[\w.-]+=|-{0,2}[\w.-]{2,}:(?!\\|\/\/)\s*)([\s\S]*)$/) ?? [];
  const named = SECRET_NAME.test(label) && !ONLY_REFERENCES.test(text.slice(label.length));
  if (named || [text, decoded(text)].some((t) => SECRET_VALUE.test(t) || namesPassword(t) || givesSecret(t))) return `${label}<redacted>`;
  const shown = value === repoRoot || value.startsWith(repoRoot + path.sep) ? rel(repoRoot, value) : value;
  if (KEY_SHAPE.test(decoded(shown.replace(/\$\{\w+\}/g, "$")))) return `${label}<redacted>`; // on what is shown: the repo's own folder may look like a key
  // The path of a URL is no path on this machine (that of `file:` is), so the scheme goes before the look for one
  return HOME_PATH.test(decoded(shown)) || ABSOLUTE_PATH.test(shown.replace(URL_SCHEME, "")) ? `${label}<absolute path>` : label + shown;
}

function scanMcp(
  repoRoot: string,
  warnings: string[],
): PluginMcp[] {
  const mcpPath = path.join(repoRoot, ".mcp.json");
  if (!fs.existsSync(mcpPath)) return [];

  let raw: string;
  try {
    raw = fs.readFileSync(mcpPath, "utf-8");
  } catch {
    warnings.push(".mcp.json exists but could not be read");
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warnings.push(".mcp.json is not valid JSON");
    return [];
  }

  if (typeof parsed !== "object" || parsed === null) {
    warnings.push(".mcp.json must hold a JSON object");
    return [];
  }

  const mcpServers: PluginMcp[] = [];
  const root = parsed as Record<string, unknown>;

  // Support both { servers: { name: {...} } } and { mcpServers: { name: {...} } } layouts
  const serversMap =
    (root["servers"] as Record<string, unknown> | undefined) ??
    (root["mcpServers"] as Record<string, unknown> | undefined) ??
    {};

  for (const [name, cfg] of Object.entries(serversMap)) {
    const c = (cfg ?? {}) as Record<string, unknown>;
    mcpServers.push({
      name,
      command: typeof c["command"] === "string" ? publicArg(repoRoot, c["command"]) : undefined,
      args: Array.isArray(c["args"])
        ? (c["args"] as unknown[]).map((a) => (typeof a === "object" ? "<redacted>" : String(a))).map((a, i, all) => publicArg(repoRoot, a, all[i - 1]))
        : undefined,
    });
  }

  return mcpServers;
}

// ---------------------------------------------------------------------------
// Repo name + description helpers
// ---------------------------------------------------------------------------

function repoName(repoRoot: string): string {
  // Try package.json "name" field first
  const pkgPath = path.join(repoRoot, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = readJson(pkgPath) ?? {};
      if (typeof pkg["name"] === "string" && (pkg["name"] as string).length > 0) {
        return pkg["name"] as string;
      }
    } catch {
      // Intentionally silent
    }
  }
  // Fall back to directory name
  return path.basename(repoRoot);
}

function repoDescription(repoRoot: string): string {
  // Try package.json "description" first
  const pkgPath = path.join(repoRoot, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = readJson(pkgPath) ?? {};
      if (typeof pkg["description"] === "string" && (pkg["description"] as string).length > 0) {
        return pkg["description"] as string;
      }
    } catch {
      // Intentionally silent
    }
  }
  // Fall back to first line of README.md
  const readmePath = path.join(repoRoot, "README.md");
  if (fs.existsSync(readmePath)) return firstLine(readmePath);
  return "";
}

function repoVersion(repoRoot: string): string {
  const pkgPath = path.join(repoRoot, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = readJson(pkgPath) ?? {};
      if (typeof pkg["version"] === "string") return pkg["version"] as string;
    } catch {
      // Intentionally silent
    }
  }
  return "0.1.0";
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface ScanResult {
  /** plugsmith's inventory (written as manifest.json). */
  manifest: PluginManifest;
  /** Catalog envelope: counts plus the inventory (returned, not written). */
  marketplace: MarketplaceEntry;
  /** What Claude Code reads, and which of the two files were written or kept. */
  claude: { plugin: ClaudePluginJson; marketplace: ClaudeMarketplaceJson; written: string[]; kept: string[] };
  outputDir: string;
}

export interface BuildOptions {
  /** Compute and return results without writing files. */
  dry?: boolean;
  /** Replace an existing plugin.json and marketplace.json. */
  force?: boolean;
}

/**
 * Scan `repoRoot` and emit .claude-plugin/plugin.json, marketplace.json and manifest.json.
 *
 * @param repoRoot - Path to the repo to scan.
 * @param options  - `true` (dry run, the old signature) or { dry, force }.
 * @returns The inventory, the catalog envelope, the Claude Code files, and the output directory.
 */
export function buildPlugin(repoRoot: string, options: boolean | BuildOptions = false): ScanResult {
  const { dry = false, force = false } = typeof options === "boolean" ? { dry: options } : options;
  const absRoot = path.resolve(repoRoot);
  const startMs = Date.now();

  if (!fs.existsSync(absRoot)) {
    throw new Error(`repoRoot does not exist: ${absRoot}`);
  }

  const warnings: string[] = [];

  // Scan all harness surfaces
  const skills = scanSkills(absRoot, warnings);
  const commands = scanMarkdown(absRoot, "commands", warnings);
  const agents = scanMarkdown(absRoot, "agents", warnings);
  const hooks = scanHooks(absRoot, warnings);
  const mcpServers = scanMcp(absRoot, warnings);

  // Warn if nothing was found at all
  if (
    skills.length === 0 &&
    commands.length === 0 &&
    agents.length === 0 &&
    hooks.length === 0 &&
    mcpServers.length === 0
  ) {
    warnings.push(
      "No harness surfaces found (skills/, commands/ and agents/, at the root or under .claude/; hooks/; .mcp.json). " +
        "Is this an agent-native repo?",
    );
  }

  const now = new Date().toISOString();

  const manifest: PluginManifest = {
    schemaVersion: "1.0.0",
    name: repoName(absRoot),
    version: repoVersion(absRoot),
    description: repoDescription(absRoot),
    emittedAt: now,
    repoRoot: ".",
    skills,
    commands,
    agents,
    hooks,
    mcpServers,
    warnings,
  };

  const marketplace: MarketplaceEntry = {
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    publishedAt: now,
    skillCount: skills.length,
    commandCount: commands.length,
    hookCount: hooks.length,
    mcpCount: mcpServers.length,
    manifest,
  };

  const outputDir = path.join(absRoot, ".claude-plugin");
  const derived = deriveClaudeFiles(absRoot, manifest.description, force ? null : readJson(path.join(outputDir, "plugin.json")));
  warnings.push(...derived.warnings);
  const written: string[] = [];
  const kept: string[] = [];

  if (!dry) {
    refuseLinkOut(absRoot, outputDir);
    fs.mkdirSync(outputDir, { recursive: true });
    const inventory = path.join(outputDir, "manifest.json");
    refuseLinkOut(absRoot, inventory);
    if (fs.existsSync(inventory) && !force && !isPlugsmithInventory(inventory)) kept.push("manifest.json");
    else {
      writeJson(absRoot, inventory, manifest);
      written.push("manifest.json");
    }
    for (const [file, body] of [["plugin.json", derived.plugin], ["marketplace.json", derived.marketplace]] as const) {
      const target = path.join(outputDir, file);
      if (fs.existsSync(target) && !force && !isPlugsmithLegacy(target)) {
        kept.push(file);
        continue;
      }
      writeJson(absRoot, target, body);
      written.push(file);
    }
  }

  // Observability: append a JSONL entry to logs/build-runs.jsonl
  logBuildRun({ repoRoot: absRoot, manifest, marketplace, dry, durationMs: Date.now() - startMs });

  return { manifest, marketplace, claude: { plugin: derived.plugin, marketplace: derived.marketplace, written, kept }, outputDir };
}

/** Stop at a link that leads out of the repository (or nowhere): in someone else's repository it would send the write to any file of yours. */
function refuseLinkOut(root: string, target: string): void {
  if (!fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) return;
  if (fs.existsSync(target) && fs.realpathSync(target).startsWith(fs.realpathSync(root) + path.sep)) return;
  throw new Error(`${rel(root, target)} is a link that leads out of the repository, so plugsmith does not write there`);
}

function writeJson(root: string, file: string, body: unknown): void {
  refuseLinkOut(root, file);
  fs.writeFileSync(file, JSON.stringify(body, null, 2) + "\n", "utf-8");
}

/** A manifest.json that plugsmith wrote may always be replaced; one that a person wrote may not. */
function isPlugsmithInventory(file: string): boolean {
  const j = readJson(file);
  return typeof j === "object" && j !== null && "schemaVersion" in j && "emittedAt" in j;
}

/** A marketplace.json in plugsmith's old catalog format (not Claude Code's) may always be replaced. */
function isPlugsmithLegacy(file: string): boolean {
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf-8")) as Record<string, unknown>;
    return "manifest" in j && "skillCount" in j && !("owner" in j);
  } catch {
    return false;
  }
}
