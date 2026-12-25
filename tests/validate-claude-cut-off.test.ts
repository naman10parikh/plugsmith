/**
 * plugsmith/tests/validate-claude-cut-off.test.ts
 *
 * A claude that starts but is stopped by spawnSync (time limit or output buffer) is a failed check, not a missing
 * claude. A stand-in claude overflows the buffer, which takes the same path as the 60 second limit but is quick.
 */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { validatePlugin } from "../src/validate.js";

describe("validatePlugin withClaude", () => {
  it("reports a claude run that was cut off as run and failed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-cut-"));
    const saved = process.env.PATH;
    try {
      fs.mkdirSync(path.join(dir, "bin"));
      fs.mkdirSync(path.join(dir, ".claude-plugin"));
      fs.writeFileSync(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "demo" }));
      fs.writeFileSync(path.join(dir, "bin", "claude"), "#!/bin/sh\nyes problem | head -n 400000\nexit 1\n", { mode: 0o755 });
      process.env.PATH = `${path.join(dir, "bin")}${path.delimiter}${saved ?? ""}`;

      const r = validatePlugin(dir, { withClaude: true });
      expect(r.claude?.ran).toBe(true);
      expect(r.claude?.ok).toBe(false);
    } finally {
      process.env.PATH = saved;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
