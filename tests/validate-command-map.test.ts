/** plugsmith/tests/validate-command-map.test.ts: a commands map is checked like any other component path. */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin } from "../src/validate.js";

function check(commands: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  fs.mkdirSync(path.join(dir, ".claude-plugin"));
  fs.mkdirSync(path.join(dir, "commands"));
  fs.writeFileSync(path.join(dir, "commands", "status.md"), "Show status.\n");
  fs.writeFileSync(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "map-tools", commands }));
  return validatePlugin(dir).errors.join("\n");
}

describe("commands map", () => {
  it("checks the source path of every entry", () => {
    expect(check({ status: { source: "./commands/missing.md" } })).toMatch(/commands: path not found: \.\/commands\/missing\.md/);
    expect(check({ status: { source: "commands/status.md" } })).toMatch(/must start with "\.\/"/);
    expect(check({ status: {} })).toMatch(/exactly one of source or content/);
  });

  it("accepts an existing source and inline content", () => {
    expect(check({ status: { source: "./commands/status.md" }, about: { content: "Explain the plugin." } })).toBe("");
  });
});
