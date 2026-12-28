/** plugsmith/tests/mcp-odd-lines.test.ts: the MCP server, run as its own process, outlives any line and answers each request once. */

import { afterAll, beforeAll, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
let dir = "";

// The server runs from dist/src/: compile it, and what it imports, into a throwaway package with that layout
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-mcp-"));
  fs.mkdirSync(path.join(dir, "dist", "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ type: "module" }));
  for (const name of ["mcp-server", "builder", "claude", "validate", "run-log"]) {
    const { outputText } = ts.transpileModule(fs.readFileSync(path.join(SRC, `${name}.ts`), "utf-8"), {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    });
    fs.writeFileSync(path.join(dir, "dist", "src", `${name}.js`), outputText);
  }
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

interface Answer {
  id: unknown;
  error?: { code: number; message: string };
}

/** Send the messages, close the input right after the last one, and return the exit code and every answer. */
function ask(...messages: unknown[]): { status: number | null; answers: Answer[]; short: unknown[] } {
  const input = messages.map((m) => JSON.stringify(m)).join("\n");
  const r = spawnSync(process.execPath, [path.join(dir, "dist", "src", "mcp-server.js")], { cwd: dir, input, encoding: "utf-8" });
  const answers = r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Answer);
  return { status: r.status, answers, short: answers.map((a) => [a.id, a.error?.code ?? "result"]) };
}
const call = (id: unknown, name: unknown, args?: unknown): object => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

it("answers lines that are no request, unknown names and U+2028 as JSON-RPC asks, and goes on", () => {
  const { status, short } = ask(
    null, 12, [],
    { jsonrpc: "2.0", id: 1, method: "tools/call" },
    call(2, "toString"),
    { jsonrpc: "2.0", id: 3, method: "toString" },
    call("a\u{2028}b\u{2029}", "validate_plugin", { repo_root: "/nowhere/\u{2028}\u{2029}" }), // JSON.stringify leaves both as they are
    { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 3 } },
    { jsonrpc: "2.0", id: 4, method: "tools/list" },
  );
  expect(short).toEqual([[null, -32600], [null, -32600], [null, -32600], [1, -32601], [2, -32601], [3, -32601], ["a\u{2028}b\u{2029}", "result"], [4, "result"]]);
  expect(status).toBe(0);
});

it("goes on after a name or a file that would stop it", () => {
  const file = path.join(dir, "null.json");
  fs.writeFileSync(file, "null");
  const odd = path.join(dir, "odd.json");
  fs.writeFileSync(odd, '{"schemaVersion":{"toString":1}}');
  const { status, short } = ask(
    { jsonrpc: "2.0", id: 1, method: { toString: 1 } },
    call(2, { toString: 1 }),
    call(3, "validate_manifest", { manifest_path: file }),
    call(4, "validate_manifest", { manifest_path: odd }),
    { jsonrpc: "2.0", id: 5, method: "ping" },
  );
  expect(short).toEqual([[null, -32600], [2, -32601], [3, -32003], [4, "result"], [5, "result"]]);
  expect(status).toBe(0);
});

it("refuses a mistyped argument instead of writing files", () => {
  const repo = path.join(dir, "repo");
  fs.mkdirSync(repo);
  const { answers } = ask(
    call(1, "build_plugin", { repo_root: repo, dry: "true" }),
    call(2, "build_plugin", { repo_root: repo, dry_run: true }),
    call(3, "build_plugin", { repoRoot: repo }),
    call(4, "build_plugin", { repo_root: 5 }),
  );
  expect(answers.map((a) => a.error?.message)).toEqual([
    "dry must be a boolean",
    'unknown argument "dry_run"; build_plugin takes repo_root, dry, force',
    'unknown argument "repoRoot"; build_plugin takes repo_root, dry, force',
    "repo_root must be a string",
  ]);
  expect(fs.existsSync(path.join(repo, ".claude-plugin")) || fs.existsSync(path.join(dir, ".claude-plugin"))).toBe(false);
});

it("sends a long answer whole when the input closes right after the request", () => {
  const method = "m".repeat(200_000);
  const { status, answers } = ask({ jsonrpc: "2.0", id: 1, method });
  expect(answers[0]?.error?.message.endsWith(method)).toBe(true);
  expect(status).toBe(0);
});

it("refuses an empty repo_root, which would mean its own folder, and answers under an id above 2^53 as it was written", () => {
  expect(ask(call(1, "build_plugin", { repo_root: "" })).short).toEqual([[1, -32602]]);
  expect(fs.existsSync(path.join(dir, ".claude-plugin"))).toBe(false);
  const input = '{"jsonrpc":"2.0","id":9007199254740993,"method":"ping"}\n{"params":{"id":1},"id":-12345678901234567890,"method":"nope"}\n{"id":7,"method":"ping"}\n';
  const { stdout } = spawnSync(process.execPath, [path.join(dir, "dist", "src", "mcp-server.js")], { cwd: dir, input, encoding: "utf-8" });
  expect(stdout.split("\n").map((l) => l.match(/"id":([^,]*),/)?.[1])).toEqual(["9007199254740993", "-12345678901234567890", "7", undefined]);
});
