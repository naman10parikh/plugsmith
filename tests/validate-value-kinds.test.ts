/** plugsmith/tests/validate-value-kinds.test.ts: what Claude Code refuses to load is never called valid, and what it loads is. Each verdict was read from `claude plugin validate` 2.1.358. */

import { expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin } from "../src/validate.js";

/** Errors for a plugin.json and the one entry of a marketplace.json; undefined leaves the file out. */
function check(plugin: object | string | undefined, entry?: object, market: object = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-kinds-"));
  const files: Record<string, unknown> = {
    "plugin.json": plugin,
    "marketplace.json": entry && { name: "demo", owner: { name: "Ada" }, plugins: [{ name: "demo", source: "./", ...entry }], ...market },
  };
  fs.mkdirSync(path.join(dir, ".claude-plugin"));
  fs.mkdirSync(path.join(dir, "hooks"));
  for (const [name, body] of Object.entries(files)) {
    if (body !== undefined) fs.writeFileSync(path.join(dir, ".claude-plugin", name), typeof body === "string" ? body : JSON.stringify(body));
  }
  return validatePlugin(dir).errors.join("\n");
}
const DEMO = { name: "demo" };

it("refuses a value copied from package.json in a form Claude Code does not take", () => {
  expect(check({ ...DEMO, repository: { type: "git", url: "https://github.com/a/b.git" } })).toBe("plugin.json: repository must be a string");
  expect(check({ ...DEMO, keywords: "review, lint" })).toBe("plugin.json: keywords must be a list of strings");
  expect(check({ ...DEMO, version: 1, description: null })).toBe("plugin.json: version must be a string\nplugin.json: description must be a string");
  expect(check({ ...DEMO, author: { name: "" } })).toMatch(/author must be an object with a name/);
  expect(check(DEMO, { author: "Ada" })).toMatch(/plugins\[0\]\.author must be an object with a name/);
  expect(check(DEMO, { version: 2 })).toMatch(/plugins\[0\]\.version must be a string/);
  expect(check(DEMO, {}, { metadata: { version: 1 } })).toBe("marketplace.json: metadata.version must be a string");
});

it("refuses paths and names Claude Code cannot load", () => {
  expect(check({ ...DEMO, hooks: "./hooks/" })).toBe('hooks: "./hooks/" must be a .json file');
  expect(check({ ...DEMO, types: "./hooks/" })).toBe('types: "./hooks/" must be a .d.ts file');
  expect(check({ name: "de\u{202e}mo" })).toMatch(/control characters/);
  expect(check(DEMO, { skills: ["skills/one"] })).toBe('marketplace.json: plugins[0].skills: "skills/one" must start with "./"');
  expect(check(DEMO, { source: "./a\\..\\..\\b" })).toMatch(/source contains "\.\."/);
  expect(check(DEMO, { source: { source: "git-subdir", url: "https://example.com/a.git", path: "../b" } })).toMatch(/source\.path contains "\.\."/);
  expect(check(DEMO, { source: { source: "github", repo: "a/b", sha: "abc1234" } })).toMatch(/source\.sha must be a full commit SHA/);
  expect(check(DEMO, { name: "claude-helper", source: { source: "github", repo: "a/b" } })).toMatch(/plugins\[0\]\.name "claude-helper" is reserved/);
  expect(check(DEMO, {}, { name: "a..b" })).toMatch(/no "\.\."/);
});

it("gives a verdict, not a crash, on a source type that is no text", () => {
  expect(check(DEMO, { source: { source: { toString: 1 } } })).toMatch(/not a known source type/);
});

it("accepts a byte order mark, and an entry with strict: false that needs no plugin.json", () => {
  expect(check(`\u{FEFF}${JSON.stringify(DEMO)}`)).toBe("");
  expect(check(undefined, { strict: false, skills: ["./skills/one"] })).toBe("");
});
