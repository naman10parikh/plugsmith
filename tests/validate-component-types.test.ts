/** plugsmith/tests/validate-component-types.test.ts: a component key of the wrong type is an error, not inline config. */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin } from "../src/validate.js";

function check(fields: Record<string, unknown>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  fs.mkdirSync(path.join(dir, ".claude-plugin"));
  fs.writeFileSync(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "typed-tools", ...fields }));
  return validatePlugin(dir).errors.join("\n");
}

describe("component key types", () => {
  it("refuses an object, a number or null where only paths are allowed", () => {
    expect(check({ agents: { reviewer: "./agents/reviewer.md" } })).toMatch(/^agents: /);
    expect(check({ skills: [{ path: "./x" }] })).toMatch(/^skills: /);
    expect(check({ outputStyles: 5 })).toMatch(/^outputStyles: /);
    expect(check({ hooks: null })).toMatch(/^hooks: /);
  });

  it("still accepts inline hooks, MCP servers and a commands map", () => {
    expect(check({ hooks: [{ Stop: [] }], mcpServers: { kit: { command: "npx" } }, commands: { about: { content: "Hi." } } })).toBe("");
  });
});
