/**
 * plugsmith/src/validate.ts
 *
 * Check a repository's .claude-plugin/plugin.json and marketplace.json the way Claude Code would, without
 * Claude Code: required fields, plugin and marketplace names, `./` component paths that exist inside the
 * plugin, agent files ending in .md, skill entries that are folders, and a one-plugin marketplace entry.
 * With `withClaude`, it also runs the real `claude plugin validate` (read-only) and reports its verdict.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { ID_PATTERN, RESERVED_MARKETPLACE_NAMES, reservedPluginName } from "./claude.js";

/** The top-level plugin.json keys Claude Code documents. Kept current by scripts/field-drift.mjs. */
export const KNOWN_PLUGIN_FIELDS = [
  "$schema", "name", "displayName", "version", "description", "author", "homepage", "repository", "license",
  "keywords", "metadata", "icon", "documentationUrl", "supportUrl", "privacyPolicyUrl", "termsOfServiceUrl",
  "defaultEnabled", "dependencies", "settings", "userConfig", "types", "channels", "skills", "commands", "agents",
  "hooks", "mcpServers", "lspServers", "outputStyles", "workflows", "experimental",
];

/** The plugin source types of a marketplace entry, with the fields each one requires. */
const SOURCE_FIELDS = new Map([
  ["github", ["repo"]], ["url", ["url"]], ["git-subdir", ["url", "path"]], ["npm", ["package"]],
  ["archive", ["url"]], ["command", ["command"]],
]);

function isSourceObject(src: unknown): boolean {
  if (typeof src !== "object" || src === null) return false;
  const o = src as Record<string, unknown>;
  const fields = SOURCE_FIELDS.get(String(o["source"]));
  return fields !== undefined && fields.every((f) => typeof o[f] === "string" && o[f] !== "");
}

export interface PluginCheck {
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** The real `claude plugin validate` verdict, when it was run. */
  claude?: { ran: boolean; ok: boolean; output: string };
}

function read(file: string, errors: string[]): Record<string, unknown> | null {
  if (!fs.existsSync(file)) return null;
  try {
    const j: unknown = JSON.parse(fs.readFileSync(file, "utf-8"));
    if (j && typeof j === "object" && !Array.isArray(j)) return j as Record<string, unknown>;
    errors.push(`${path.basename(file)} must hold a JSON object`);
    return null;
  } catch (e) {
    errors.push(`${path.basename(file)} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

function checkPaths(root: string, key: string, value: unknown, errors: string[]): void {
  if (value === undefined) return;
  // Only these keys take inline config; commands takes a map, but not inside an array
  const inline = ["hooks", "mcpServers", "lspServers", "experimental.monitors"].includes(key) || (key === "commands" && !Array.isArray(value));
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
    if (p.split("/").includes("..")) {
      errors.push(`${key}: "${p}" contains ".."`);
      continue;
    }
    const abs = path.join(root, p);
    if (!fs.existsSync(abs)) {
      errors.push(`${key}: path not found: ${p}`);
      continue;
    }
    if (key === "agents" && !p.endsWith(".md")) errors.push(`agents: "${p}" must be an .md file (folders are not accepted)`);
    if (key === "skills" && !fs.statSync(abs).isDirectory()) errors.push(`skills: "${p}" must be a folder`);
  }
}

/** Validate `<root>/.claude-plugin/plugin.json` and `marketplace.json`. */
export function validatePlugin(root: string, opts: { withClaude?: boolean } = {}): PluginCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const dir = path.join(root, ".claude-plugin");
  const plugin = read(path.join(dir, "plugin.json"), errors);
  const market = read(path.join(dir, "marketplace.json"), errors);

  // A marketplace whose plugins all live elsewhere (./plugins/x, another repo) needs no plugin.json at its own root
  const listed = market?.["plugins"];
  const onlyOtherPlugins =
    Array.isArray(listed) &&
    listed.length > 0 &&
    listed.every((p: Record<string, unknown> | null) => p?.["source"] && ![".", "./", "./."].includes(p["source"] as string));
  if (!plugin && !onlyOtherPlugins && !fs.existsSync(path.join(dir, "plugin.json"))) {
    errors.push(".claude-plugin/plugin.json is missing (Claude Code reads only this file; manifest.json is not enough)");
  }
  if (plugin) {
    const name = plugin["name"];
    if (typeof name !== "string" || !name) errors.push("plugin.json: name is required");
    else {
      if (/[\s@:/\\]/.test(name)) errors.push(`plugin.json: name "${name}" may not contain spaces, @, : or path separators`);
      const reserved = reservedPluginName(name);
      if (reserved === "error") errors.push(`plugin.json: name "${name}" is reserved: it passes as one of Anthropic's own`);
      if (reserved === "warning") warnings.push(`plugin.json: name "${name}" reads as one of Anthropic's own`);
    }
    const a = plugin["author"];
    if (a !== undefined && (typeof a !== "object" || a === null || typeof (a as Record<string, unknown>)["name"] !== "string")) {
      errors.push("plugin.json: author must be an object with a name");
    }
    if (a === undefined) warnings.push("plugin.json: no author");
    if (plugin["homepage"] !== undefined) {
      try {
        new URL(String(plugin["homepage"]));
      } catch {
        errors.push("plugin.json: homepage must be a URL, or the plugin fails to load");
      }
    }
    for (const key of ["skills", "commands", "agents", "hooks", "mcpServers", "lspServers", "outputStyles", "workflows"]) checkPaths(root, key, plugin[key], errors);
    const experimental = plugin["experimental"] as Record<string, unknown> | null | undefined;
    for (const key of ["themes", "monitors"]) checkPaths(root, `experimental.${key}`, experimental?.[key], errors);
    // commands may also be a map of name to { source } or { content }: each source is a component path too
    const commandMap = plugin["commands"];
    if (commandMap && typeof commandMap === "object" && !Array.isArray(commandMap)) {
      for (const [command, entry] of Object.entries(commandMap as Record<string, unknown>)) {
        const c = (entry ?? {}) as Record<string, unknown>;
        if ((typeof c["source"] === "string") === (typeof c["content"] === "string")) errors.push(`commands: "${command}" must set exactly one of source or content`);
        else checkPaths(root, "commands", c["source"], errors);
      }
    }
    for (const key of Object.keys(plugin)) {
      if (!KNOWN_PLUGIN_FIELDS.includes(key)) warnings.push(`plugin.json: unknown field '${key}'; Claude Code ignores it`);
    }
  }

  if (market) {
    const name = market["name"];
    if (typeof name !== "string" || !name) errors.push("marketplace.json: name is required");
    else {
      if (!ID_PATTERN.test(name)) errors.push(`marketplace.json: name "${name}" may use only letters, digits, ".", "_" and "-", starting with a letter or digit`);
      if (RESERVED_MARKETPLACE_NAMES.has(name.toLowerCase())) errors.push(`marketplace.json: "${name}" is a reserved marketplace name`);
    }
    const owner = market["owner"] as Record<string, unknown> | undefined;
    if (!owner || typeof owner["name"] !== "string" || !owner["name"]) errors.push("marketplace.json: owner.name is required");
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
        const pn = p?.["name"];
        if (typeof pn !== "string" || !ID_PATTERN.test(pn)) errors.push(`marketplace.json: plugins[${i}].name is missing or not a valid id`);
        else if (seen.has(pn)) errors.push(`marketplace.json: duplicate plugin name "${pn}"`);
        else seen.add(pn);
        const src = p?.["source"];
        if (src === undefined) errors.push(`marketplace.json: plugins[${i}].source is required`);
        else if (typeof src === "string" && src !== "." && !(bareNames && /^[^/\\]+$/.test(src)) && !src.startsWith("./")) errors.push(`marketplace.json: plugins[${i}].source "${src}" must start with "./"`);
        else if (typeof src === "string" && src.split("/").includes("..")) errors.push(`marketplace.json: plugins[${i}].source contains ".."`);
        else if (typeof src !== "string" && !isSourceObject(src)) errors.push(`marketplace.json: plugins[${i}].source is not a known source type with its required fields`);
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
