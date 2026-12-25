/** plugsmith/tests/validate-mcp-bundle-url.test.ts: mcpServers may name an MCP bundle by its https URL. */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin } from "../src/validate.js";

function check(mcpServers: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  fs.mkdirSync(path.join(dir, ".claude-plugin"));
  fs.writeFileSync(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "bundle-tools", mcpServers }));
  return validatePlugin(dir).errors.join("\n");
}

describe("MCP bundle URLs", () => {
  it("accepts an https .mcpb or .dxt URL", () => {
    expect(check("https://example.com/server.mcpb")).toBe("");
    expect(check(["https://example.com/server.dxt"])).toBe("");
  });

  it("still refuses plain http and other file types", () => {
    expect(check("http://example.com/server.mcpb")).toMatch(/must start with/);
    expect(check("https://example.com/server.json")).toMatch(/must start with/);
  });
});
