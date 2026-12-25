/** plugsmith/tests/validate-plugin-root.test.ts: "." and bare names under metadata.pluginRoot are valid sources. */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin } from "../src/validate.js";

function check(source: string, pluginRoot?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  fs.mkdirSync(path.join(dir, ".claude-plugin"));
  fs.mkdirSync(path.join(dir, "plugins", "formatter"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "formatter" }));
  fs.writeFileSync(
    path.join(dir, ".claude-plugin", "marketplace.json"),
    JSON.stringify({ name: "acme", owner: { name: "A" }, ...(pluginRoot ? { metadata: { pluginRoot } } : {}), plugins: [{ name: "formatter", source }] }),
  );
  return validatePlugin(dir).errors.join("\n");
}

describe("relative marketplace sources", () => {
  it("accepts the root as \".\" and a bare name under metadata.pluginRoot", () => {
    expect(check(".")).toBe("");
    expect(check("formatter", "./plugins")).toBe("");
  });

  it("still refuses a bare name without a usable pluginRoot, a path without ./ and ..", () => {
    expect(check("formatter")).toMatch(/must start with/);
    expect(check("formatter", "../plugins")).toMatch(/must start with/);
    expect(check("team/formatter", "./plugins")).toMatch(/must start with/);
    expect(check("..", "./plugins")).toMatch(/contains "\.\."/);
  });
});
