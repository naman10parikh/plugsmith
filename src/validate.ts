/**
 * plugsmith/src/validate.ts
 *
 * Check a repository's .claude-plugin/plugin.json and marketplace.json the way Claude Code would, without
 * Claude Code: required fields, plugin and marketplace names, `./` component paths that exist inside the
 * plugin, agent files ending in .md, skill entries that are folders, a one-plugin marketplace entry, and the hooks
 * and MCP servers that load with the plugin.
 * With `withClaude`, it also runs the real `claude plugin validate` (read-only) and reports its verdict.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { ID_PATTERN, RESERVED_MARKETPLACE_NAMES, isFile, isUrl, reservedPluginName } from "./claude.js";

/** The top-level plugin.json keys Claude Code documents. Kept current by scripts/field-drift.mjs. */
export const KNOWN_PLUGIN_FIELDS = [
  "$schema", "name", "displayName", "version", "description", "author", "homepage", "repository", "license",
  "keywords", "metadata", "icon", "documentationUrl", "supportUrl", "privacyPolicyUrl", "termsOfServiceUrl",
  "defaultEnabled", "dependencies", "settings", "userConfig", "types", "channels", "skills", "commands", "agents",
  "hooks", "mcpServers", "lspServers", "outputStyles", "workflows", "experimental",
];

const isText = (v: unknown): v is string => typeof v === "string";
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isPerson = (v: unknown): boolean =>
  isObject(v) && isText(v["name"]) && v["name"] !== "" && [v["email"], v["url"]].every((x) => x === undefined || isText(x));
const climbs = (p: string): boolean => p.split(/[\\/]/).includes("..");

/** The kinds of value a key can take, by the words an error uses for them. */
const KINDS = {
  "a string": isText,
  "a URL": isUrl,
  "a list": (v: unknown): boolean => Array.isArray(v),
  "a list of strings": (v: unknown): boolean => Array.isArray(v) && v.every(isText),
  "an object": isObject,
  "an object with a name (email and url, if any, are strings)": isPerson,
  "true or false": (v: unknown): boolean => typeof v === "boolean",
};
type Kinds = Record<string, keyof typeof KINDS>;

/** What Claude Code requires of these keys (read from `claude plugin validate` 2.1.358): with any other value it refuses the whole file. */
const PLUGIN_KINDS: Kinds = {
  $schema: "a string", displayName: "a string", version: "a string", description: "a string", repository: "a string",
  license: "a string", types: "a string", homepage: "a URL", author: "an object with a name (email and url, if any, are strings)",
  keywords: "a list of strings", dependencies: "a list", channels: "a list", settings: "an object", userConfig: "an object",
  defaultEnabled: "true or false",
};
const ENTRY_KINDS: Kinds = { ...PLUGIN_KINDS, category: "a string", tags: "a list of strings", strict: "true or false" };
const MARKET_KINDS: Kinds = {
  $schema: "a string", version: "a string", description: "a string", metadata: "an object",
  allowCrossMarketplaceDependenciesOn: "a list of strings", forceRemoveDeletedPlugins: "true or false",
};

function checkKinds(o: Record<string, unknown>, kinds: Kinds): string[] {
  return Object.entries(kinds).flatMap(([key, kind]) => (o[key] === undefined || KINDS[kind](o[key]) ? [] : [`${key} must be ${kind}`]));
}

/** The plugin source types of a marketplace entry, with the fields each one requires. */
const SOURCE_FIELDS = new Map([
  ["github", ["repo"]], ["url", ["url"]], ["git-subdir", ["url", "path"]], ["npm", ["package"]],
  ["archive", ["url"]], ["command", ["command"]],
]);

function isSourceObject(src: unknown): boolean {
  if (typeof src !== "object" || src === null) return false;
  const o = src as Record<string, unknown>;
  const fields = SOURCE_FIELDS.get(o["source"] as string);
  const registry = o["source"] === "npm" ? o["registry"] : undefined;
  if (registry !== undefined && !(isUrl(registry) && /^https?:/i.test(registry))) return false;
  return fields !== undefined && fields.every((f) => typeof o[f] === "string" && o[f] !== "") && ["ref", "version"].every((f) => o[f] === undefined || isText(o[f]));
}

export interface PluginCheck {
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** The real `claude plugin validate` verdict, when it was run. */
  claude?: { ran: boolean; ok: boolean; output: string };
}

/** `warnings` is given for plugin.json and marketplace.json, where Claude Code skips a byte order mark; it refuses one in the hooks and MCP files. */
function read(file: string, errors: string[], warnings?: string[]): Record<string, unknown> | null {
  if (!fs.existsSync(file)) return null;
  try {
    let text = fs.readFileSync(file, "utf-8");
    if (text.startsWith("\u{FEFF}")) {
      if (!warnings) {
        errors.push(`${path.basename(file)} starts with a byte order mark, which Claude Code refuses here: save it as UTF-8 without one`);
        return null;
      }
      warnings.push(`${path.basename(file)} starts with a byte order mark: Claude Code loads it, but the public plugin directory refuses it`);
      text = text.slice(1);
    }
    const j: unknown = JSON.parse(text);
    if (j && typeof j === "object" && !Array.isArray(j)) return j as Record<string, unknown>;
    errors.push(`${path.basename(file)} must hold a JSON object`);
    return null;
  } catch (e) {
    errors.push(`${path.basename(file)} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** `root` is null for a marketplace entry: its folder may be in another repository, so whether a path exists is not checked. */
function checkPaths(root: string | null, key: string, value: unknown, errors: string[]): void {
  if (value === undefined) return;
  // Only these keys take inline config, or a .json file that holds it; commands takes a map, but not inside an array
  const config = ["hooks", "mcpServers", "lspServers", "experimental.monitors"].includes(key);
  const inline = config || (key === "commands" && !Array.isArray(value));
  const list = Array.isArray(value) ? value : [value];
  for (const p of list) {
    if (typeof p !== "string") {
      if (!inline || typeof p !== "object" || p === null) errors.push(`${key}: ${JSON.stringify(p)} must be a path that starts with "./"`);
      continue;
    }
    if (key === "skills" && (p === "." || p === "./")) continue;
    if (key === "mcpServers" && /^https:\/\/\S+\.(mcpb|dxt)$/.test(p)) continue; // a bundle URL: Claude Code downloads it
    if (!p.startsWith("./")) {
      errors.push(`${key}: "${p}" must start with "./"`);
      continue;
    }
    if (climbs(p)) {
      errors.push(`${key}: "${p}" contains ".."`);
      continue;
    }
    if (root !== null && !fs.existsSync(path.join(root, p))) {
      errors.push(`${key}: path not found: ${p}`);
      continue;
    }
    if (key === "agents" && !p.endsWith(".md")) errors.push(`agents: "${p}" must be an .md file (folders are not accepted)`);
    if (key === "types" && !p.endsWith(".d.ts")) errors.push(`types: "${p}" must be a .d.ts file`);
    if (config && !p.endsWith(".json") && !(key === "mcpServers" && /\.(mcpb|dxt)$/.test(p))) errors.push(`${key}: "${p}" must be a .json file`);
    if (key === "skills" && root !== null && !fs.statSync(path.join(root, p)).isDirectory()) errors.push(`skills: "${p}" must be a folder`);
  }
}

/** What a hook of each type must hold, as text. */
const HOOK_FIELDS = new Map([["command", ["command"]], ["prompt", ["prompt"]], ["agent", ["prompt"]], ["http", ["url"]], ["mcp_tool", ["server", "tool"]]]);

/** What is wrong with one hook, if anything. */
function hookFault(h: unknown): string | null {
  const fields = isObject(h) ? HOOK_FIELDS.get(h["type"] as string) : undefined;
  if (!isObject(h) || !fields) return `needs a type: ${[...HOOK_FIELDS.keys()].join(", ")}`;
  const missing = fields.find((f) => !isText(h[f]) || (f === "url" && !isUrl(h[f])));
  if (missing) return `needs ${missing} as ${missing === "url" ? "a URL" : "a string"}`;
  return h["timeout"] === undefined || (typeof h["timeout"] === "number" && h["timeout"] > 0) ? null : "needs a timeout above 0, as a number";
}

/** Claude Code skips a hook it cannot read, but refuses the plugin when that is a PreToolUse or PermissionRequest hook: it may be a guard. */
function checkHooks(where: string, events: Record<string, unknown>, errors: string[], warnings: string[]): void {
  for (const [event, groups] of Object.entries(events)) {
    const guards = event === "PreToolUse" || event === "PermissionRequest";
    const say = (at: string, fault: string): void => void (guards ? errors : warnings).push(`${where}: ${event}${at} ${fault}${guards ? "" : "; Claude Code skips it, so this hook never runs"}`);
    if (!Array.isArray(groups)) {
      say("", "must be a list");
      continue;
    }
    groups.forEach((g: unknown, i) => {
      if (!isObject(g) || !Array.isArray(g["hooks"])) return say(`[${i}]`, 'must be an object with a "hooks" list');
      if (g["matcher"] !== undefined && !isText(g["matcher"])) say(`[${i}]`, "needs its matcher as a string");
      g["hooks"].forEach((h: unknown, j) => {
        const fault = hookFault(h);
        if (fault) say(`[${i}].hooks[${j}]`, fault);
      });
    });
  }
}

const isTextMap = (v: unknown): boolean => v === undefined || (isObject(v) && Object.values(v).every(isText));

/** What is wrong with one MCP server, if anything: Claude Code drops such a server when the plugin loads. */
function serverFault(s: unknown): string | null {
  if (!isObject(s)) return "must be an object";
  const type = s["type"] ?? "stdio";
  if (s["timeout"] !== undefined && typeof s["timeout"] !== "number") return "needs its timeout as a number";
  if (type === "stdio") {
    if (s["type"] === undefined && s["command"] === undefined && s["url"] !== undefined) return 'has a url but no type: set "type" to "http", "sse" or "ws"';
    if (!isText(s["command"]) || s["command"] === "") return "needs a command";
    if (s["args"] !== undefined && !KINDS["a list of strings"](s["args"])) return "needs its args as a list of strings";
    return isTextMap(s["env"]) ? null : "needs its env as an object of strings";
  }
  if (!["http", "sse", "ws", "streamable-http"].includes(type as string)) return "has a type a plugin cannot use (stdio, http, sse or ws)";
  if (!isText(s["url"]) || !(s["url"].includes("${") || isUrl(s["url"]))) return "needs a full url";
  return isTextMap(s["headers"]) ? null : "needs its headers as an object of strings";
}

function checkServers(where: string, servers: Record<string, unknown>, errors: string[]): void {
  for (const [name, server] of Object.entries(servers)) {
    const fault = serverFault(server);
    if (fault) errors.push(`${where}: server "${name}" ${fault}`);
  }
}

/** The hooks and MCP servers themselves: inline, in the .json files a key names, and in the two files that load without a key. */
function checkConfig(root: string | null, o: Record<string, unknown>, errors: string[], warnings: string[]): void {
  const inline = (key: string): Array<Record<string, unknown>> => [o[key]].flat().filter(isObject);
  const files = (key: string, byDefault: string): string[] =>
    root === null ? [] : [...new Set([byDefault, ...[o[key]].flat().filter(isText).filter((p) => p.startsWith("./") && p.endsWith(".json") && !climbs(p)).map((p) => path.posix.normalize(p))])].filter((p) => isFile(path.join(root, p)));

  for (const events of inline("hooks")) checkHooks("hooks", events, errors, warnings);
  for (const file of files("hooks", "hooks/hooks.json")) {
    const j = read(path.join(root ?? "", file), errors);
    if (!j) continue;
    const modules = Array.isArray(j["modules"]) ? j["modules"] : [];
    for (const m of modules.filter(isText)) if (!isFile(path.join(root ?? "", path.dirname(file), m))) errors.push(`${file}: module not found: ${m}`);
    if (j["hooks"] === undefined && modules.length > 0) continue;
    if (isObject(j["hooks"])) checkHooks(file, j["hooks"], errors, warnings);
    else errors.push(`${file} needs a top-level "hooks" object, as in settings.json`);
  }
  for (const servers of inline("mcpServers")) checkServers("mcpServers", servers, errors);
  for (const file of files("mcpServers", ".mcp.json")) {
    const j = read(path.join(root ?? "", file), errors);
    const servers = j?.["mcpServers"] ?? j; // the servers may also stand at the top, without the mcpServers key
    if (isObject(servers)) checkServers(file, servers, errors);
    else if (j && !Array.isArray(servers)) errors.push(`${file}: mcpServers must be an object`);
  }
}

/** Every component path of a plugin.json or of a marketplace entry, and the hooks and MCP servers behind them. */
function checkComponents(root: string | null, o: Record<string, unknown>, warnings: string[]): string[] {
  const errors: string[] = [];
  for (const key of ["skills", "commands", "agents", "hooks", "mcpServers", "lspServers", "outputStyles", "workflows", "types"]) checkPaths(root, key, o[key], errors);
  const experimental = o["experimental"] as Record<string, unknown> | null | undefined;
  for (const key of ["themes", "monitors"]) checkPaths(root, `experimental.${key}`, experimental?.[key], errors);
  // commands may also be a map of name to { source } or { content }: each source is a component path too
  const commandMap = o["commands"];
  if (commandMap && typeof commandMap === "object" && !Array.isArray(commandMap)) {
    for (const [command, entry] of Object.entries(commandMap as Record<string, unknown>)) {
      const c = (entry ?? {}) as Record<string, unknown>;
      if ((typeof c["source"] === "string") === (typeof c["content"] === "string")) errors.push(`commands: "${command}" must set exactly one of source or content`);
      else checkPaths(root, "commands", c["source"], errors);
    }
  }
  checkConfig(root, o, errors, warnings);
  return errors;
}

/** Validate `<root>/.claude-plugin/plugin.json` and `marketplace.json`. */
export function validatePlugin(root: string, opts: { withClaude?: boolean } = {}): PluginCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const dir = path.join(root, ".claude-plugin");
  const plugin = read(path.join(dir, "plugin.json"), errors, warnings);
  const market = read(path.join(dir, "marketplace.json"), errors, warnings);

  // A marketplace needs no plugin.json at its own root when its plugins live elsewhere (./plugins/x, another repo) or say everything in their entry (strict: false)
  const listed = market?.["plugins"];
  const onlyOtherPlugins =
    Array.isArray(listed) &&
    listed.length > 0 &&
    listed.every((p: Record<string, unknown> | null) => p?.["source"] && (p["strict"] === false || ![".", "./", "./."].includes(p["source"] as string)));
  if (!plugin && !onlyOtherPlugins && !fs.existsSync(path.join(dir, "plugin.json"))) {
    errors.push(".claude-plugin/plugin.json is missing (Claude Code reads only this file; manifest.json is not enough)");
  }
  if (plugin) {
    const name = plugin["name"];
    if (typeof name !== "string" || !name) errors.push("plugin.json: name is required");
    else {
      if (/[\s@:/\\\p{Cc}\p{Bidi_C}]/u.test(name)) errors.push(`plugin.json: name "${name}" may not contain spaces, @, :, path separators or control characters`);
      const reserved = reservedPluginName(name);
      if (reserved === "error") errors.push(`plugin.json: name "${name}" is reserved: it passes as one of Anthropic's own`);
      if (reserved === "warning") warnings.push(`plugin.json: name "${name}" reads as one of Anthropic's own`);
    }
    errors.push(...checkKinds(plugin, PLUGIN_KINDS).map((e) => `plugin.json: ${e}`), ...checkComponents(root, plugin, warnings));
    if (plugin["author"] === undefined) warnings.push("plugin.json: no author");
    for (const key of Object.keys(plugin)) {
      if (!KNOWN_PLUGIN_FIELDS.includes(key)) warnings.push(`plugin.json: unknown field '${key}'; Claude Code ignores it`);
    }
  }

  if (market) {
    const name = market["name"];
    if (typeof name !== "string" || !name) errors.push("marketplace.json: name is required");
    else {
      if (!ID_PATTERN.test(name) || name.includes("..")) errors.push(`marketplace.json: name "${name}" may use only letters, digits, ".", "_" and "-", starting with a letter or digit, and no ".."`);
      if (RESERVED_MARKETPLACE_NAMES.has(name.toLowerCase())) errors.push(`marketplace.json: "${name}" is a reserved marketplace name`);
    }
    if (!isPerson(market["owner"])) errors.push("marketplace.json: owner.name is required (owner.email and owner.url, if any, are strings)");
    errors.push(...checkKinds(market, MARKET_KINDS).map((e) => `marketplace.json: ${e}`));
    if (isObject(market["metadata"])) errors.push(...checkKinds(market["metadata"], { version: "a string", description: "a string", pluginRoot: "a string" }).map((e) => `marketplace.json: metadata.${e}`));
    if (!market["description"]) warnings.push("marketplace.json: no description");
    const plugins = market["plugins"];
    if (!Array.isArray(plugins)) errors.push("marketplace.json: plugins must be an array");
    else {
      if (plugins.length === 0) warnings.push("marketplace.json: no plugins defined");
      const seen = new Set<string>();
      // With metadata.pluginRoot (a relative path inside the marketplace), a source may be a bare folder name
      const pluginRoot = (market["metadata"] as Record<string, unknown> | null | undefined)?.["pluginRoot"];
      const bareNames = typeof pluginRoot === "string" && !path.isAbsolute(pluginRoot) && !pluginRoot.split("/").includes("..");
      plugins.forEach((p: Record<string, unknown>, i: number) => {
        if (isObject(p)) errors.push(...[...checkKinds(p, ENTRY_KINDS), ...checkComponents(null, p, warnings)].map((e) => `marketplace.json: plugins[${i}].${e}`));
        const pn = p?.["name"];
        if (typeof pn !== "string" || !ID_PATTERN.test(pn)) errors.push(`marketplace.json: plugins[${i}].name is missing or not a valid id`);
        else if (seen.has(pn)) errors.push(`marketplace.json: duplicate plugin name "${pn}"`);
        else seen.add(pn);
        if (isText(pn) && reservedPluginName(pn) === "error") errors.push(`marketplace.json: plugins[${i}].name "${pn}" is reserved: it passes as one of Anthropic's own`);
        const src = p?.["source"];
        if (src === undefined) errors.push(`marketplace.json: plugins[${i}].source is required`);
        else if (typeof src === "string" && src !== "." && !(bareNames && /^[^/\\]+$/.test(src)) && !src.startsWith("./")) errors.push(`marketplace.json: plugins[${i}].source "${src}" must start with "./"`);
        else if (typeof src === "string" && climbs(src)) errors.push(`marketplace.json: plugins[${i}].source contains ".."`);
        else if (typeof src !== "string" && !isSourceObject(src)) errors.push(`marketplace.json: plugins[${i}].source is not a known source type with its required fields`);
        else if (isObject(src) && isText(src["path"]) && climbs(src["path"])) errors.push(`marketplace.json: plugins[${i}].source.path contains ".."`);
        else if (isObject(src) && src["sha"] !== undefined && !(isText(src["sha"]) && /^[0-9a-f]{40}$/.test(src["sha"]))) errors.push(`marketplace.json: plugins[${i}].source.sha must be a full commit SHA: 40 characters, in lowercase`);
      });
    }
  }

  const result: PluginCheck = { ok: errors.length === 0, errors, warnings };
  if (opts.withClaude) {
    const r = spawnSync("claude", ["plugin", "validate", root], { encoding: "utf-8", timeout: 60_000 });
    // Only a missing claude counts as not run; a run that timed out or was cut off is a failed check
    const ran = (r.error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT";
    result.claude = { ran, ok: r.error === undefined && r.status === 0, output: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-12).join("\n") };
  }
  return result;
}
