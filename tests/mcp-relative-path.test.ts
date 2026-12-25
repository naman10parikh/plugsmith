/** Every MCP server that runs a path relative to the repo gets a warning. */

import { it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { deriveClaudeFiles } from "../src/claude.js";

it("warns about a script at the repo root and about a relative command", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  fs.writeFileSync(path.join(dir, "server.js"), "");
  fs.writeFileSync(
    path.join(dir, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        script: { command: "node", args: ["server.js"] },
        binary: { command: "./bin/server" },
        pkg: { command: "npx", args: ["-y", "some-package.js"] },
        system: { command: "/usr/bin/env", args: ["node"] },
      },
    }),
  );

  const w = deriveClaudeFiles(dir, "").warnings.join("\n");
  expect(w).toContain('server "script" runs a relative path (server.js)');
  expect(w).toContain('server "binary" runs a relative path (./bin/server)');
  expect(w).not.toContain('server "pkg"');
  expect(w).not.toContain('server "system"');
});
