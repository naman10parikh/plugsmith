/** plugsmith/tests/validate-source-object.test.ts: a marketplace entry's source object names a known type and its fields. */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin } from "../src/validate.js";

function check(source: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  fs.mkdirSync(path.join(dir, ".claude-plugin"));
  fs.writeFileSync(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "src-tools" }));
  fs.writeFileSync(
    path.join(dir, ".claude-plugin", "marketplace.json"),
    JSON.stringify({ name: "src-tools", owner: { name: "A" }, plugins: [{ name: "src-tools", source }] }),
  );
  return validatePlugin(dir).errors.join("\n");
}

describe("marketplace source objects", () => {
  it("refuses a source that matches no type or lacks a required field", () => {
    for (const bad of [null, 5, {}, { source: "github" }, { source: "git", url: "https://example.com/a.git" }, { source: "git-subdir", url: "a/b" }]) {
      expect(check(bad), JSON.stringify(bad)).toMatch(/plugins\[0\]\.source is not a known source type/);
    }
  });

  it("accepts complete source objects", () => {
    for (const good of [{ source: "github", repo: "a/b" }, { source: "url", url: "https://example.com/a.git" }, { source: "npm", package: "a" }]) {
      expect(check(good), JSON.stringify(good)).toBe("");
    }
  });
});
