/**
 * plugsmith/tests/build-run-logger.test.ts
 *
 * The Bash hook runs from dist/src/hooks/. Compile it into a throwaway package with that layout, run it the way
 * Claude Code does (JSON on stdin), and check that the line lands in logs/ at the package root.
 */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "hooks", "build-run-logger.ts");

describe("build-run-logger hook", () => {
  it("writes to logs/ at the package root, not dist/logs/", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-logger-"));
    try {
      const hook = path.join(dir, "dist", "src", "hooks", "build-run-logger.js");
      const { outputText } = ts.transpileModule(fs.readFileSync(SOURCE, "utf-8"), {
        compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
      });
      fs.mkdirSync(path.dirname(hook), { recursive: true });
      fs.writeFileSync(hook, outputText);
      fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ type: "module" }));

      const input = JSON.stringify({ tool_name: "Bash", tool_response: "[plugsmith] demo: wrote plugin.json" });
      execFileSync(process.execPath, [hook], { input });

      expect(fs.existsSync(path.join(dir, "dist", "logs"))).toBe(false);
      const line = fs.readFileSync(path.join(dir, "logs", "build-runs.jsonl"), "utf-8").trim();
      expect(JSON.parse(line)).toMatchObject({ source: "hook", output: "[plugsmith] demo: wrote plugin.json" });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
