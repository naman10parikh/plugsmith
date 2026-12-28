/**
 * plugsmith/tests/cli-unknown-option.test.ts
 *
 * A mistyped option must stop the CLI before it writes or approves anything. The CLI is compiled into a throwaway
 * package with the dist/src/ layout, next to stand-ins for the modules it calls.
 */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.ts");

describe("plugsmith with an unknown option", () => {
  it("exits 2 without building on --dry-run and without approving on --sandbox", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-option-"));
    try {
      const { outputText } = ts.transpileModule(fs.readFileSync(SOURCE, "utf-8"), {
        compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
      });
      const files: Record<string, string> = {
        "package.json": JSON.stringify({ type: "module", version: "0.0.0" }),
        "dist/src/cli.js": outputText,
        "dist/src/builder.js":
          "import { writeFileSync } from 'node:fs';\nexport const buildPlugin = (root) => { writeFileSync(root + '/built', ''); throw new Error('built'); };\n",
        "dist/src/recall.js": "export const recall = () => [];\n",
        "dist/src/validate.js": "export const validatePlugin = () => ({ ok: true, errors: [], warnings: [] });\n",
        "dist/src/sandbox.js": "export const validateInE2B = async () => ({ ok: true, files: 1, output: '' });\n",
      };
      fs.mkdirSync(path.join(dir, "dist", "src"), { recursive: true });
      for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, rel), body);
      const run = (...a: string[]) => spawnSync(process.execPath, [path.join(dir, "dist", "src", "cli.js"), ...a], { encoding: "utf-8" });

      const build = run(dir, "--force", "--dry-run");
      expect(fs.existsSync(path.join(dir, "built"))).toBe(false);
      expect(build.status).toBe(2);
      expect(build.stderr).toContain("--dry-run");

      // An empty name would mean this folder, and a second folder would go unread
      for (const words of [[""], ["validate", ""], [dir, dir], ["validate", dir, "/nowhere"]]) expect(run(...words).status, words.join(" ")).toBe(2);
      expect(fs.existsSync(path.join(dir, "built"))).toBe(false);

      expect(run("validate", dir, "--sandbox").status).toBe(2);
      expect(run("validate", dir, "--sandbox=e2b").status).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
