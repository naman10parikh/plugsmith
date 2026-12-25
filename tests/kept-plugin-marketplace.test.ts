/** A marketplace.json written next to a kept plugin.json must describe that plugin. */

import { it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildPlugin } from "../src/builder.js";

it("takes the marketplace name, description and owner from a kept plugin.json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  fs.mkdirSync(path.join(dir, ".claude-plugin"));
  fs.writeFileSync(
    path.join(dir, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "hand-made", description: "By hand.", author: { name: "Ada", email: "ada@example.com" } }),
  );

  const { claude, manifest } = buildPlugin(dir);
  expect(claude.kept).toEqual(["plugin.json"]);
  expect(claude.plugin.name).toBe("hand-made");
  expect(JSON.parse(fs.readFileSync(path.join(dir, ".claude-plugin", "marketplace.json"), "utf-8"))).toEqual({
    name: "hand-made",
    owner: { name: "Ada" },
    description: "By hand.",
    plugins: [{ name: "hand-made", source: "./", description: "By hand." }],
  });
  expect(manifest.warnings.join("\n")).not.toContain("no author");
});
