/** A key with no telling name beside it, as in the path of an address, stays out of the public inventory too. */

import { it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildPlugin } from "../src/builder.js";

function argsInInventory(args: string[][]): unknown[] {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  const mcpServers = Object.fromEntries(args.map((a, i) => [`s${i}`, { command: "npx", args: a }]));
  fs.writeFileSync(path.join(dir, ".mcp.json"), JSON.stringify({ mcpServers }));
  return buildPlugin(dir, true).manifest.mcpServers.map((s) => s.args);
}

it("keeps a key out that stands in the path of an address, alone, or after a user name", () => {
  const made = "0a1b2c3d".repeat(4); // no real key: only the shape of one
  const args = [
    ["-y", "mcp-remote", `https://mcp.example.dev/fc-${made}/v2/mcp`],
    ["-y", "mcp-remote", "https://hooks.example.com/mcp/0a1b2c3d-1111-4222-8333-0a1b2c3d4e5f/sse"],
    ["-y", "mcp-remote", "https://store.example.com/box?sv=2024&sig=hunter2"],
    [`glpat-${made}`, `npm_${made}`, `--dir=${made}`],
    ["-u", "ada:hunter2", "--user", "ada:hunter2"],
  ];
  const shown = JSON.stringify(argsInInventory(args));
  for (const part of ["0a1b2c3d", "hunter2"]) expect(shown, part).not.toContain(part);
});

it("leaves packages, versions, digests, commits and ordinary addresses as they are", () => {
  const args = [
    ["-y", "@modelcontextprotocol/server-filesystem@2025.8.21", "./data", "--features=database,docs"],
    ["run", "-u", "1000:1000", "-p", "8080:80", `acme/srv@sha256:${"0a1b2c3d".repeat(8)}`],
    ["--from", `git+https://github.com/acme/srv@${"0a1b2c3d".repeat(5)}`, "srv", "https://mcp.example.com/v2/sse", "${API_KEY_FOR_THE_SECOND_SERVER_2}"],
  ];
  expect(argsInInventory(args)).toEqual(args);
});
