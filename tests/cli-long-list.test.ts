/** plugsmith/tests/cli-long-list.test.ts: a list of errors longer than a pipe holds (64 KB) comes out whole. */

import { expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.ts");

it("prints every error of plugsmith validate into a pipe, with or without the clean room, and still exits 1", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-long-"));
  try {
    const { outputText } = ts.transpileModule(fs.readFileSync(SOURCE, "utf-8"), {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    });
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ type: "module", version: "0.0.0" }),
      "dist/src/cli.js": outputText,
      "dist/src/builder.js": "export const buildPlugin = () => { throw new Error('not used'); };\n",
      "dist/src/recall.js": "export const recall = () => [];\n",
      "dist/src/validate.js": "export const validatePlugin = () => ({ ok: false, errors: Array.from({ length: 9000 }, (_, i) => 'error number ' + i + ' of a long list'), warnings: [] });\n",
      "dist/src/sandbox.js": "export const validateInE2B = async () => ({ ok: true, files: 1, output: '' });\n",
    };
    fs.mkdirSync(path.join(dir, "dist", "src"), { recursive: true });
    for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, rel), body);

    const cli = path.join(dir, "dist", "src", "cli.js");
    // the reader starts late, so the pipe is full when the CLI is done
    for (const [option, lines] of [["--claude", 9001], ["--sandbox=e2b", 9002]] as const) {
      const piped = spawnSync("sh", ["-c", '"$0" "$1" validate "$2" "$3" | (sleep 1; cat)', process.execPath, cli, dir, option], { encoding: "utf-8" });
      expect(piped.stdout.trimEnd().split("\n"), option).toHaveLength(lines);
      expect(spawnSync(process.execPath, [cli, "validate", dir, option]).status, option).toBe(1);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
