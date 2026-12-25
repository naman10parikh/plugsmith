/** plugsmith/tests/validate-all-component-keys.test.ts: every component key that holds a path is checked. */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin } from "../src/validate.js";

function check(fields: Record<string, unknown>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  fs.mkdirSync(path.join(dir, ".claude-plugin"));
  fs.mkdirSync(path.join(dir, "flows"));
  fs.writeFileSync(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "more-tools", ...fields }));
  return validatePlugin(dir).errors.join("\n");
}

describe("every component key", () => {
  it("reports missing paths under workflows, lspServers and experimental", () => {
    expect(check({ workflows: "./missing/" })).toMatch(/workflows: path not found/);
    expect(check({ lspServers: "lsp.json" })).toMatch(/lspServers: "lsp\.json" must start with/);
    expect(check({ experimental: { themes: "./missing/" } })).toMatch(/experimental\.themes: path not found/);
    expect(check({ experimental: { monitors: "./missing.json" } })).toMatch(/experimental\.monitors: path not found/);
  });

  it("accepts existing paths and inline config", () => {
    const monitors = [{ name: "m", command: "true", description: "d" }];
    const lspServers = { go: { command: "gopls", extensionToLanguage: { ".go": "go" } } };
    expect(check({ workflows: "./flows/", lspServers, experimental: { monitors } })).toBe("");
  });
});
