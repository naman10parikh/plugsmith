/** The inventory is a public file: no secret and no home-folder path from .mcp.json may reach it. */

import { it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildPlugin } from "../src/builder.js";

it("keeps secrets and absolute paths in .mcp.json out of manifest.json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  const mcpServers = {
    db: { command: "npx", args: ["-y", "server-postgres", "postgresql://ada:hunter2@db.example.com/app", "${DB_URL:-postgres://ada:hunter2@db/app}"] },
    files: { command: "/Users/ada/bin/node", args: [path.join(dir, "dist", "server.js"), "/Users/ada/Documents"] },
    api: { command: "npx", args: ["--api-key", "hunter2", "--token=hunter2", "-e", "APP_SECRET=hunter2", "--header", "X-Api-Key: hunter2"] },
    shell: { command: "sh", args: ["-c", "export API_KEY=hunter2 && node server.js", "node '/Users/ada/server.js'"] },
    fine: { command: "npx", args: ["-y", "@acme/mcp@latest", "https://mcp.example.com/sse", "--header", "Authorization: Bearer ${TOKEN}"] },
    windows: { command: "cmd", args: ["/c", "npx", "-y", "@acme/mcp"] },
  };
  fs.writeFileSync(path.join(dir, ".mcp.json"), JSON.stringify({ mcpServers }));

  buildPlugin(dir);
  const written = fs.readFileSync(path.join(dir, ".claude-plugin", "manifest.json"), "utf-8");
  expect(written).not.toContain("hunter2");
  expect(written).not.toContain("/Users/ada");
  expect(written).not.toContain(dir);

  const servers = (JSON.parse(written) as { mcpServers: Array<{ name: string; args: string[] }> }).mcpServers;
  expect(servers.find((s) => s.name === "files")?.args[0]).toBe("./dist/server.js");
  expect(servers.find((s) => s.name === "fine")?.args).toEqual(mcpServers.fine.args);
  expect(servers.find((s) => s.name === "windows")?.args).toEqual(mcpServers.windows.args);
});
