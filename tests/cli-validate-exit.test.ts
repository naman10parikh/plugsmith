/**
 * plugsmith/tests/cli-validate-exit.test.ts
 *
 * The CLI runs from dist/src/. Compile it into a throwaway package with that layout, next to stand-ins for the
 * checks it calls, and look at the exit code. No sandbox is started and claude is not run.
 */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.ts");

describe("plugsmith validate --claude --sandbox=e2b", () => {
  it("exits 1 when claude plugin validate failed, even if the clean room passed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-cli-"));
    try {
      const { outputText } = ts.transpileModule(fs.readFileSync(SOURCE, "utf-8"), {
        compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
      });
      const files: Record<string, string> = {
        "package.json": JSON.stringify({ type: "module", version: "0.0.0" }),
        "dist/src/cli.js": outputText,
        "dist/src/builder.js": "export const buildPlugin = () => { throw new Error('not used'); };\n",
        "dist/src/recall.js": "export const recall = () => [];\n",
        "dist/src/validate.js":
          "export const validatePlugin = () => ({ ok: true, errors: [], warnings: [], claude: { ran: true, ok: false, output: '' } });\n",
        "dist/src/sandbox.js": "export const validateInE2B = async () => ({ ok: true, files: 1, output: '' });\n",
      };
      fs.mkdirSync(path.join(dir, "dist", "src"), { recursive: true });
      for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, rel), body);

      const r = spawnSync(process.execPath, [path.join(dir, "dist", "src", "cli.js"), "validate", dir, "--claude", "--sandbox=e2b"], { encoding: "utf-8" });
      expect(r.stdout).toContain("claude plugin validate: FAILED");
      expect(r.stdout).toMatch(/clean room .*: passed/);
      expect(r.status).toBe(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
