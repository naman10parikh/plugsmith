/**
 * plugsmith/tests/validate-non-object.test.ts
 *
 * A plugin file can be valid JSON and still not be an object. Such a file has no name, so it must not pass.
 */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin } from "../src/validate.js";

function plugin(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-null-"));
  fs.mkdirSync(path.join(dir, ".claude-plugin"));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, ".claude-plugin", name), body);
  return dir;
}

describe("validatePlugin on JSON that is not an object", () => {
  it("refuses a plugin.json or a marketplace.json that holds null", () => {
    const first = validatePlugin(plugin({ "plugin.json": "null" }));
    expect(first.ok).toBe(false);
    expect(first.errors.join("\n")).toMatch(/plugin\.json must hold a JSON object/);

    const second = validatePlugin(plugin({ "plugin.json": JSON.stringify({ name: "demo" }), "marketplace.json": "null" }));
    expect(second.ok).toBe(false);
    expect(second.errors.join("\n")).toMatch(/marketplace\.json must hold a JSON object/);
  });
});
