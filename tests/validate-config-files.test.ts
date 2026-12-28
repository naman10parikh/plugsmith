/** plugsmith/tests/validate-config-files.test.ts: hooks and MCP servers that Claude Code refuses are never called valid. Each verdict below is that of `claude plugin validate`. */

import { expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin, type PluginCheck } from "../src/validate.js";

const BOM = "\u{FEFF}";
const RUN = { type: "command", command: "x" };

function check(files: Record<string, unknown>, plugin: object = {}, entry?: object): PluginCheck {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-config-"));
  const all: Record<string, unknown> = { ".claude-plugin/plugin.json": { name: "demo", author: { name: "A" }, ...plugin }, ...files };
  if (entry) all[".claude-plugin/marketplace.json"] = { name: "demo", owner: { name: "A" }, description: "d", plugins: [{ name: "demo", source: "./", ...entry }] };
  for (const [rel, body] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof body === "string" ? body : JSON.stringify(body));
  }
  const result = validatePlugin(dir);
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

it("refuses a hooks file that Claude Code cannot load", () => {
  for (const body of ["{", "null", "[]", "{}", `${BOM}{"hooks":{}}`, { hooks: [] }, { hooks: null }, { Stop: [{ hooks: [RUN] }] }, { modules: [] }, { modules: ["./gone.js"] }]) {
    expect(check({ "hooks/hooks.json": body }).ok, JSON.stringify(body)).toBe(false);
    expect(check({ "extra.json": body }, { hooks: "./extra.json" }).ok, `named: ${JSON.stringify(body)}`).toBe(false);
  }
  expect(check({ "hooks/hooks.json": { hooks: {} } })).toMatchObject({ ok: true, warnings: [] });
});

it("refuses a permission hook that cannot be read, and warns about any other", () => {
  const groups: unknown[] = [RUN, null, { matcher: "x" }, { matcher: 5, hooks: [RUN] }, ...[null, { type: "shell", command: "x" }, { type: "command" }, { ...RUN, timeout: "5" }, { ...RUN, timeout: 0 }, { type: "prompt" }, { type: "http", url: "x" }, { type: "mcp_tool" }].map((h) => ({ hooks: [h] }))];
  for (const hooks of [{ hooks: [] }, ...groups.map((g) => [g])]) {
    for (const event of ["PreToolUse", "PermissionRequest"]) {
      expect(check({ "hooks/hooks.json": { hooks: { [event]: hooks } } }).ok, JSON.stringify(hooks)).toBe(false);
      expect(check({}, { hooks: { [event]: hooks } }).ok, `inline: ${JSON.stringify(hooks)}`).toBe(false);
    }
    const other = check({ "hooks/hooks.json": { hooks: { Stop: hooks } } });
    expect([other.ok, other.warnings.join()], JSON.stringify(hooks)).toEqual([true, expect.stringContaining("this hook never runs")]);
  }
  const fine = [RUN, { ...RUN, timeout: 5 }, { type: "agent", prompt: "x" }, { type: "http", url: "https://h.example" }, { type: "mcp_tool", server: "a", tool: "b" }];
  expect(check({ "hooks/hooks.json": { hooks: { PreToolUse: [{ matcher: "Bash", hooks: fine }] } } })).toMatchObject({ ok: true, warnings: [] });
});

it("refuses an MCP server that Claude Code drops", () => {
  for (const body of ["{", "null", "5", `${BOM}{"mcpServers":{}}`, { mcpServers: 5 }, { servers: { a: { command: "x" } } }]) expect(check({ ".mcp.json": body }).ok, JSON.stringify(body)).toBe(false);
  const dropped: unknown[] = [null, "x", [], {}, { command: "" }, { command: "x", args: "y" }, { command: "x", args: [5] }, { command: "x", env: { A: 5 } }, { command: "x", env: null }, { command: "x", timeout: "5" },
    { url: "https://h.example" }, { type: "http" }, { type: "http", url: "nope" }, { type: "http", url: "https://h.example", headers: { A: 5 } }, { type: "sdk", name: "x" }, { type: "stdio" }];
  for (const server of dropped) {
    expect(check({ ".mcp.json": { mcpServers: { a: server } } }).ok, JSON.stringify(server)).toBe(false);
    expect(check({ "m.json": { a: server } }, { mcpServers: "./m.json" }).ok, `named: ${JSON.stringify(server)}`).toBe(false);
    expect(check({}, {}, { mcpServers: { a: server } }).ok, `entry: ${JSON.stringify(server)}`).toBe(false);
  }
  const loaded = [{ command: "x" }, { type: "stdio", command: "x", args: ["y"], env: { A: "b" } }, { type: "http", url: "${API_URL}/mcp" }, { type: "sse", url: "https://h.example" }, { type: "ws", url: "wss://h.example" }];
  for (const server of loaded) expect(check({ ".mcp.json": { mcpServers: { a: server } } }).errors, JSON.stringify(server)).toEqual([]);
});

it("refuses an npm source whose registry is no web address", () => {
  const source = (registry: unknown): boolean => check({}, {}, { source: { source: "npm", package: "x", registry } }).ok;
  expect([source(5), source("nope"), source("ftp://r.example"), source("https://r.example")]).toEqual([false, false, false, true]);
});

it("says that the public directory refuses a plugin.json with a byte order mark", () => {
  const r = check({ ".claude-plugin/plugin.json": `${BOM}{"name":"demo","author":{"name":"A"}}` });
  expect([r.ok, r.warnings.join()]).toEqual([true, expect.stringContaining("byte order mark")]);
});
