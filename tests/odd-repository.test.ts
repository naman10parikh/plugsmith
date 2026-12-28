/** plugsmith/tests/odd-repository.test.ts: an odd file in a repository neither stops the build, nor leaves the repository, nor shows an email or a token. */

import { expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildPlugin } from "../src/builder.js";
import { validatePlugin } from "../src/validate.js";

const SKILL = "---\nname: one\ndescription: Use when testing.\n---\n# one\n";

/** A folder that holds the repository, so a write outside it shows. */
function repo(files: Record<string, string>, links: Record<string, string> = {}): { outer: string; dir: string } {
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-odd-"));
  const dir = path.join(outer, "repo");
  const place = (rel: string): string => (fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }), path.join(dir, rel));
  for (const [rel, body] of Object.entries({ "package.json": JSON.stringify({ name: "odd-kit", author: "Ada" }), "skills/one/SKILL.md": SKILL, ...files })) fs.writeFileSync(place(rel), body);
  for (const [rel, target] of Object.entries(links)) fs.symlinkSync(target, place(rel));
  return { outer, dir };
}

it("builds a repository with a link that leads nowhere, and leaves it out", () => {
  const { dir } = repo({ ".claude/agents/ok.md": SKILL }, { ".claude/agents/gone.md": "../../shared/gone.md", ".claude/commands/gone.md": "/nowhere/gone.md" });
  const { claude, manifest } = buildPlugin(dir);
  expect(claude.plugin.agents).toEqual(["./.claude/agents/ok.md"]);
  expect(claude.plugin.commands).toBeUndefined();
  expect(manifest.warnings.join("\n")).toContain("./.claude/agents/gone.md is not a file");
  expect(validatePlugin(dir).errors).toEqual([]);
});

it("builds a repository where git wrote a linked folder as a text file, as it does on Windows", () => {
  const { dir } = repo({ ".claude/skills": "../skills", ".claude/agents": "../agents", ".claude/commands": "../commands" });
  expect(buildPlugin(dir).manifest.skills.map((s) => s.name)).toEqual(["one"]);
});

it("builds a repository whose .mcp.json or one of its servers is null, and says so", () => {
  expect(buildPlugin(repo({ ".mcp.json": "null" }).dir).manifest.warnings.join()).toContain(".mcp.json must hold a JSON object");
  expect(buildPlugin(repo({ ".mcp.json": '{"mcpServers":{"a":null}}' }).dir).manifest.warnings.join()).toContain('server "a" is not an object');
});

it("does not write through a link that leads out of the repository, and still writes through one that stays inside", () => {
  for (const link of ["manifest.json", "plugin.json", "marketplace.json"]) {
    const { outer, dir } = repo({}, { [`.claude-plugin/${link}`]: "../../yours.json" });
    if (link === "manifest.json") fs.writeFileSync(path.join(outer, "yours.json"), "keep me");
    expect(() => buildPlugin(dir)).toThrow(`./.claude-plugin/${link} is a link that leads out of the repository`);
    expect(link === "manifest.json" ? fs.readFileSync(path.join(outer, "yours.json"), "utf-8") : fs.existsSync(path.join(outer, "yours.json"))).toBe(link === "manifest.json" ? "keep me" : false);
  }
  const outside = repo({}, { ".claude-plugin": ".." });
  expect(() => buildPlugin(outside.dir)).toThrow("is a link that leads out of the repository");
  expect(fs.readdirSync(outside.outer)).toEqual(["repo"]);
  const inside = repo({ "plugin-files/readme.txt": "x" }, { ".claude-plugin": "plugin-files" });
  expect(buildPlugin(inside.dir).claude.written).toContain("plugin.json");
});

it("reads the description of a SKILL.md that starts with a byte order mark", () => {
  expect(buildPlugin(repo({ "skills/one/SKILL.md": `\u{FEFF}${SKILL}` }).dir, true).manifest.skills[0]?.description).toBe("Use when testing.");
});

it("reads a package.json and a kept plugin.json that start with a byte order mark", () => {
  const { claude, manifest } = buildPlugin(repo({ "package.json": `\u{FEFF}{"name":"odd-kit","version":"1.2.3","description":"A kit.","author":"Ada"}` }).dir, true);
  expect(claude.plugin).toEqual({ name: "odd-kit", version: "1.2.3", description: "A kit.", author: { name: "Ada" } });
  expect(manifest).toMatchObject({ name: "odd-kit", version: "1.2.3", description: "A kit." });
  expect(buildPlugin(repo({ ".claude-plugin/plugin.json": '\u{FEFF}{"name":"hand-made"}' }).dir).claude.marketplace.plugins[0]?.name).toBe("hand-made");
});

it("has the guard hook report a byte order mark only where Claude Code refuses one", () => {
  const { outer, dir } = repo({ ".claude-plugin/plugin.json": '\u{FEFF}{"name":"odd-kit"}', "hooks/hooks.json": '\u{FEFF}{"hooks":{}}' });
  const guard = path.join(outer, "guard.mjs"); // a copy with no dist/ near it, so that only its own check runs
  fs.copyFileSync(fileURLToPath(new URL("../hooks/plugin-guard.mjs", import.meta.url)), guard);
  const exit = (file: string): number | null => spawnSync(process.execPath, [guard], { input: JSON.stringify({ tool_input: { file_path: path.join(dir, file) } }) }).status;
  expect([exit(".claude-plugin/plugin.json"), exit("hooks/hooks.json")]).toEqual([0, 2]);
});

it("writes no email and no token from package.json into the public files", () => {
  const authors = ["ada@example.com", "Ada <ada@example.com", { name: "Ada <ada@example.com>" }, "Ada ada@example.com"];
  for (const author of authors) {
    const { dir } = repo({ "package.json": JSON.stringify({ name: "odd-kit", author, repository: "https://ada:made-up-token@github.com/ada/odd-kit.git" }) });
    const { plugin, marketplace } = buildPlugin(dir).claude;
    expect(JSON.stringify([plugin, marketplace]), JSON.stringify(author)).not.toMatch(/@example\.com|made-up-token/);
    expect(plugin.repository).toBe("https://github.com/ada/odd-kit");
    expect(marketplace.owner.name).toBe(author === authors[0] ? "unknown" : "Ada");
  }
});

it("writes every usual form of repository as a web address", () => {
  const forms = { "git@github.com:ada/kit.git": "github.com", "github:ada/kit": "github.com", "gitlab:ada/kit": "gitlab.com", "ssh://git@h.example:22/ada/kit.git": "h.example", "git+ssh://git@h.example/ada/kit.git": "h.example", "ada/kit": "github.com", "git://h.example/ada/kit.git": "h.example" };
  for (const [repository, host] of Object.entries(forms)) {
    expect(buildPlugin(repo({ "package.json": JSON.stringify({ name: "odd-kit", repository }) }).dir, true).claude.plugin.repository, repository).toBe(`https://${host}/ada/kit`);
  }
});

it("has its own manifest.json list what this repository holds", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  // Without the build time, and in one order on every machine
  const content = (manifest: unknown): unknown => JSON.parse(JSON.stringify(manifest), (key, value: unknown) => (key === "emittedAt" ? undefined : Array.isArray(value) ? value.map((v) => JSON.stringify(v)).sort() : value));
  expect(content(JSON.parse(fs.readFileSync(path.join(root, ".claude-plugin", "manifest.json"), "utf-8")))).toEqual(content(buildPlugin(root, true).manifest));
});
