/** A marketplace repo whose plugins live elsewhere needs no plugin.json at its own root. */

import { it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin } from "../src/validate.js";

function errorsFor(...sources: unknown[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  fs.mkdirSync(path.join(dir, ".claude-plugin"));
  fs.writeFileSync(
    path.join(dir, ".claude-plugin", "marketplace.json"),
    JSON.stringify({ name: "ada-market", owner: { name: "Ada" }, description: "d", plugins: sources.map((source, i) => ({ name: `p${i}`, source })) }),
  );
  return validatePlugin(dir).errors.join("\n");
}

it("accepts a marketplace whose plugins live in subfolders or another repo", () => {
  expect(errorsFor("./plugins/one", { source: "github", repo: "ada/two" })).toBe("");
});

it("still asks for plugin.json when a listed plugin is the repo root, or nothing is listed", () => {
  expect(errorsFor("./")).toContain("plugin.json is missing");
  expect(errorsFor("./plugins/one", "./")).toContain("plugin.json is missing");
  expect(errorsFor()).toContain("plugin.json is missing");
});

it("still reports a bad source", () => {
  expect(errorsFor("plugins/one")).toContain('must start with "./"');
});
