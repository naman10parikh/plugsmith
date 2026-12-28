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

it("keeps a key and a home folder out in every form people write them, warnings included", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  const args = [
    ["--api-key", "bWFkZS11cC1odW50ZXIy="], // base64 ends in =, which once read as NAME=value
    ["--api-key", "bWFkZS11cC1odW50ZXIy=="],
    ["--token", "hunter2:second-half", "--bearer", "hunter2", "--creds", "hunter2", "sk_live_hunter2"],
    ["-e", "DB_PASS=hunter2", "--env=API_KEY=hunter2", "--env", "REGION=eu,GITHUB_PAT=hunter2"],
    ["--config", '{"apiKey":"hunter2"}', '"{\\"apiKey\\":\\"hunter2\\"}"'],
    ["--header=X-Api-Key: hunter2", "--header=Authorization: Basic hunter2"],
    ["https://mcp.example.com/mcp?auth=hunter2", "Server=db;Uid=ada;Pwd=hunter2;", "ada:hunter2@tcp(db:3306)/app"],
    ["-c", "npx -y srv --api-key hunter2", "npx -y srv --header 'X-Api-Key: hunter2'"],
    ["${API_KEY:-hunter2}", ["--api-key", "hunter2"]],
    ["node C:\\Users\\lovelace\\srv.js", "-CC:\\Users\\lovelace\\srv", "\\\\files\\lovelace\\srv.js", "node /mnt/c/Users/lovelace/srv.js", "-C/home/lovelace/srv.js", "file://localhost/home/lovelace/srv.js"],
    [`${dir}/data:/Users/lovelace/data`, `${dir}/data,/Users/lovelace/notes`, `cd ${dir} && node server.js`],
  ];
  const servers = [...args.map((a) => ({ command: "npx", args: a })), { command: "./bin/srv --api-key=hunter2 --dir /Users/lovelace" }];
  fs.writeFileSync(path.join(dir, ".mcp.json"), JSON.stringify({ mcpServers: Object.fromEntries(servers.map((s, i) => [`s${i}`, s])) }));

  buildPlugin(dir);
  const written = fs.readFileSync(path.join(dir, ".claude-plugin", "manifest.json"), "utf-8");
  for (const part of ["hunter2", "bWFkZS11cC1odW50ZXIy", "second-half", "lovelace", dir]) expect(written, part).not.toContain(part);
  expect(written).toContain("runs a relative path (./bin/srv)");
});

it("keeps an address whose password is a reference", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  const args = ["postgresql://${DB_USER}:${DB_PASS}@db.example.com/app", "--header=Authorization: Bearer ${TOKEN}", '{"apiKey":"${API_KEY}"}', "${CLAUDE_PLUGIN_ROOT}/server.js"];
  fs.writeFileSync(path.join(dir, ".mcp.json"), JSON.stringify({ mcpServers: { db: { command: "npx", args } } }));
  expect(buildPlugin(dir, true).manifest.mcpServers[0]?.args).toEqual(args);
});

it("keeps a key out that starts with -, stands percent-encoded or is very long, and leaves the flag after a flag", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-"));
  const args = [
    ["--api-key", "-hunter2xY"], ["--token", "--Hunter2/hunter2"], ["--config", "%7B%22apiKey%22%3A%22hunter2%22%7D"], ["https://h.example/mcp?config=%7B%22token%22%3A%22hunter2%22%7D"],
    ["https://h.example/mcp?dir=%2FUsers%2Flovelace%2Fdata"], [`ada:${"hunter2".repeat(60)}@tcp(db:3306)/app`],
  ];
  const plain = ["--no-auth", "--port", "80", "--token", "-y", "--api-key", "--file=x", "img:tag@sha256:0abc", "%E0%A4%A", "50%"];
  fs.writeFileSync(path.join(dir, ".mcp.json"), JSON.stringify({ mcpServers: Object.fromEntries([...args, plain].map((a, i) => [`s${i}`, { command: "npx", args: a }])) }));
  const servers = buildPlugin(dir, true).manifest.mcpServers;
  expect(JSON.stringify(servers)).not.toMatch(/hunter2|lovelace/i);
  expect(servers.at(-1)?.args).toEqual(plain);
});
