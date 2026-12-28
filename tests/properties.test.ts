/** Rules that hold for every input, each tried on 1,200 inputs from a small seeded generator. A rule that breaks prints the input; SEED=7 tries others. */
import { afterAll, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { buildPlugin } from "../src/builder.js";
import { validatePlugin } from "../src/validate.js";

vi.mock("../src/run-log.js", () => ({ logBuildRun: () => undefined, appendRunLog: () => undefined })); // keeps these builds out of logs/
const RUNS = 1200;
let seed = Number(process.env.SEED ?? 1);
/** mulberry32: a number from 0 up to n, the same on every machine for the same seed. */
function int(n: number): number {
  seed = (seed + 0x6d2b79f5) | 0;
  const t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  const u = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((u ^ (u >>> 14)) >>> 0) % n;
}
const pick = <T>(list: readonly T[]): T => list[int(list.length)] as T;
const chars = (n: number, from: string): string => Array.from({ length: n }, () => pick([...from])).join("");
const odd = (): string => chars(int(20), "aZ0 .-_/\\\"'=:;,@~$[]<>\t\n\u{7}\u{85}\u{2028}\u{2029}\u{200f}\u{e9}\u{3b1}\u{5d0}\u{627}\u{65e5}\u{1F600}");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-rules-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

it("rule 1: no value named as a secret and no absolute or home path gets from .mcp.json into manifest.json; the rest stays as it was", () => {
  const names = ["api-key", "apiKey", "API_KEY", "ACCESS_TOKEN", "clientSecret", "password", "DB_PASS", "passphrase", "pwd", "auth", "credentials", "cookie", "GITHUB_PAT"];
  const secrets: Array<(n: string, s: string) => string[]> = [(n, s) => [`--${n}`, s], (n, s) => [`--${n}=${s}`], (n, s) => ["-e", `${n}=${s}`], (n, s) => [`--env=${n}=${s}`], (n, s) => ["--env", `A=1,${n}=${s}`],
    (n, s) => ["--header", `X-${n}: ${s}`], (n, s) => [`--header=X-${n}: ${s}`], (_, s) => [`--header=Authorization: Basic ${s}`], (n, s) => [`Server=db;${n}=${s};`],
    (n, s) => ["--config", JSON.stringify({ a: 1, [n]: s })], (n, s) => ["--config", JSON.stringify(JSON.stringify({ [n]: [s] }))], (n, s) => [`\${${n}:-${s}}`],
    (n, s) => ["-c", `npx srv --${n} ${s} --port 80`], (n, s) => ["-c", `export ${n}=${s} && npx srv`], (n, s) => ["-c", `npx srv --header 'X-${n}: ${s}'`],
    (n, s) => [`https://h.example/mcp?a=1&${n}=${encodeURIComponent(s)}`], (_, s) => [`postgres://ada:${encodeURIComponent(s)}@db/app`], (_, s) => [`ada:${encodeURIComponent(s)}@tcp(db:3306)/app`]];
  const paths: Array<(p: string) => string[]> = [(p) => [p], (p) => [`--dir=${p}`], (p) => ["-v", `${p}:/data`], (p) => [`-C${p}`], (p) => ["-c", `cd ${p} && npx srv`], (p) => ["--allow", `./a,${p}`],
    (p) => [`${dir}/a:${p}`], (p) => ["--config", JSON.stringify({ dir: p })], (p) => [`file://${p}`], (p) => [`file://localhost${p}`], (p) => [`\${DIR:-${p}}`]];
  const plain: Array<(w: string) => string[]> = [(w) => ["-y", `@${w}/${w}-auth@1.2.3`, `--${w}=${w}`], (w) => [`./${w}/${w}.js`, "/c", `${w}/\u{e9}/${w}`], (w) => [`https://auth.${w}.example:8443/${w}/home/x?page=2`],
    (w) => ["-c", `cd \${CLAUDE_PLUGIN_ROOT} && npx -y ${w} --port 80`], () => ["--header", "Authorization: Bearer ${TOKEN}", "--api-key", "${API_KEY}", "--api-key=${API_KEY}"],
    (w) => ["--config", JSON.stringify({ apiKey: "${API_KEY}", [w]: 5 })], (w) => ["-e", "GITHUB_TOKEN", `ghcr.io/${w}/${w}-auth:latest`], (w) => [`--${w}=\u{65e5}\u{672c} \u{1F600}`, w.repeat(900)]];
  const inputs = Array.from({ length: RUNS }, (): { config: unknown; hidden: string[]; kept?: string[] } => {
    const [a, b] = [`Zq${chars(8, "abcXYZ0123456789")}`, `qZ${chars(8, "abcXYZ0123456789")}`];
    const secret = a + pick(["", "=", ":", "/", "+", " ", "@", "&", ";", "'", "\"", "$", "{", "\u{e9}", "\u{1F600}"]) + b + pick(["", "", "=", "=="]);
    const home = pick(["/Users/ada/", "/home/ada/", "/srv/", "/mnt/c/Users/", "~/", "~ada/", "C:\\Users\\ada\\", "D:/", "\\\\files\\ada\\"]) + a + pick(["", "/x.js", " y"]);
    const shape = int(10);
    if (shape === 0) return { config: pick([null, 5, "npx", [], { command: 5 }, { command: "npx", args: 5 }, { command: "npx", args: [null, 5, { toString: 1 }, ["--token", secret]], env: null }]), hidden: [a, b] };
    if (shape < 4) return ((kept) => ({ config: { command: "npx", args: kept }, hidden: [], kept }))(pick(plain)(chars(5, "bdfgmnrvxz")));
    const args = shape < 8 ? pick(secrets)(pick(names), secret) : pick(paths)(home);
    return { config: int(4) ? { command: "npx", args } : { command: `./bin/srv ${args.join(" ")}` }, hidden: shape < 8 ? [a, b] : [a] };
  });
  fs.writeFileSync(path.join(dir, ".mcp.json"), JSON.stringify({ mcpServers: Object.fromEntries(inputs.map((x, i) => [`s${i}`, x.config])) }));
  buildPlugin(dir);
  const written = fs.readFileSync(path.join(dir, ".claude-plugin", "manifest.json"), "utf-8");
  const servers = (JSON.parse(written) as { mcpServers: Array<{ args?: string[] }> }).mcpServers;
  inputs.forEach(({ config, hidden, kept }, i) => {
    for (const part of hidden) expect(written.includes(part), `${part} shows. Input: ${JSON.stringify(config)}`).toBe(false);
    if (kept) expect(servers[i]?.args, `Input: ${JSON.stringify(config)}`).toEqual(kept);
  });
});

it("rule 2: a request gets one answer under its own id, a notification none, any other line an error; a wrong call or a dry run writes nothing", async () => {
  const [stdin, repo, file] = [new PassThrough(), path.join(dir, "repo"), path.join(dir, "repo", "m.json")];
  let out = "";
  fs.mkdirSync(repo);
  vi.spyOn(process, "stdin", "get").mockReturnValue(stdin as never);
  vi.spyOn(process, "cwd").mockReturnValue(repo);
  vi.spyOn(process.stdout, "write").mockImplementation((text) => ((out += String(text)), true));
  await import("../src/mcp-server.js");
  const call = (id: unknown, name: unknown, args?: unknown): object => ({ id, method: "tools/call", params: { name, arguments: args } });
  for (let i = 0; i < RUNS; i++) {
    const id = pick([i, -1 - i, i + 0.5, 1e21, `${i}`, odd()]);
    const value = pick<unknown>([null, true, 0, -7, 1e21, 0.5, "", "toString", "x".repeat(9000), [], [[]], {}, { toString: 1 }]);
    fs.writeFileSync(file, JSON.stringify(value));
    const [message, want] = pick<[unknown, unknown[]]>([
      [value, [null, -32600]], [{ id, method: typeof value === "string" ? 5 : value }, [null, -32600]], [{ id: pick([null, true, [], {}]), method: "ping" }, [null, -32600]],
      [{ method: pick(["notifications/cancelled", "tools/call", odd()]), params: value }, []], [{ id, method: pick(["ping", "tools/list", "initialize"]), params: value }, [id, "result"]],
      [{ id, method: pick(["toString", "__proto__", "x".repeat(99_000), `${odd()}?`]), params: value }, [id, -32601]], [{ id, method: "tools/call" }, [id, -32601]], [call(id, pick([value, "constructor", odd()])), [id, -32601]],
      [call(id, "build_plugin", pick([{ repo_root: repo, dry: "true" }, { repo_root: repo, dry_run: true }, { repoRoot: repo }, { repo_root: 5 }, { repo_root: "" }, "x", [repo], { [`${odd()}?`]: null }])), [id, -32602]],
      [call(id, "build_plugin", { repo_root: repo, dry: true, force: null }), [id, "result"]], [call(id, "validate_plugin", { repo_root: `${odd()}?` }), [id, "result"]],
      [call(id, "validate_manifest", { manifest_path: file }), [id, typeof value === "object" && value !== null ? "result" : -32003]],
    ]);
    const line = JSON.stringify(message);
    const notJson = int(9) === 0 && pick(["NaN", "{'a':1}", JSON.stringify({ id, method: "ping" }).slice(0, -1 - int(12))]); // the last is cut off
    const bytes = Buffer.from((notJson || line) + "\n");
    const half = int(bytes.length); // a piece may end inside a character
    out = "";
    for (const piece of [bytes.subarray(0, half), bytes.subarray(half)]) stdin.write(piece);
    await new Promise(setImmediate);
    const got = out.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id: unknown; error?: { code: number } }).map((a) => [a.id, a.error?.code ?? "result"]);
    expect(got, `Input: ${bytes.toString().slice(0, 400)}`).toEqual(notJson ? [[null, -32700]] : want.length ? [want] : []);
  }
  vi.restoreAllMocks();
  expect(fs.existsSync(path.join(repo, ".claude-plugin"))).toBe(false);
});

it("rule 3: a manifest where a known field holds the wrong kind of value is never called valid; one with right values always is", () => {
  const right: Record<string, unknown[]> = { text: ["x", "", "\u{65e5}"], url: ["https://example.com/a"], texts: [[], ["a", ""]], list: [[]], object: [{}], flag: [true, false], person: [{ name: "Ada" }, { name: "\u{e9}", email: "a@b.c", url: "x" }] };
  const values: Array<[value: unknown, notWrongFor: string]> = [
    ["x", "text"], ["", "text"], ["https://example.com/a", "text url"], [5, ""], [-0.5, ""], [true, "flag"], [null, ""], [[], "texts list"], [["a", 5], "list"], [["https://example.com/a"], "texts list"],
    [{}, "object"], [{ type: "git", url: "https://github.com/a/b.git" }, "object"], [{ name: "" }, "object"], [{ name: "Ada", email: 5 }, "object"], [{ toString: 1 }, "object"],
  ];
  const [plugin, entry] = ["$schema:text displayName:text version:text description:text repository:text license:text homepage:url keywords:texts author:person dependencies:list channels:list settings:object userConfig:object defaultEnabled:flag", "category:text tags:texts strict:flag"]
    .map((fields) => fields.split(" ").map((f) => f.split(":") as [string, string])) as [Array<[string, string]>, Array<[string, string]>];
  const make = (fields: Array<[string, string]>): { good: object; bad: object; field: string } => {
    const good = Object.fromEntries(fields.filter(() => int(2)).map(([k, kind]) => [k, pick(right[kind] ?? [])]));
    const [field, kind] = pick(fields);
    return { good, field, bad: { ...good, [field]: pick(values.filter(([, fits]) => !fits.split(" ").includes(kind)))[0] } };
  };
  const errorsFor = (file: string, body: object): string[] => (fs.writeFileSync(path.join(dir, ".claude-plugin", file), JSON.stringify(body)), validatePlugin(dir).errors);
  const market = (plugins: object[]): string[] => errorsFor("marketplace.json", { name: "demo", owner: { name: "Ada" }, plugins: plugins.map((p, i) => ({ ...p, name: `p${i}`, source: "./" })) });
  fs.mkdirSync(path.join(dir, ".claude-plugin"), { recursive: true });
  fs.rmSync(path.join(dir, ".mcp.json"), { force: true }); // rule 1 left its odd servers there
  for (let i = 0; i < 200; i++) {
    const { good, bad, field } = make(plugin);
    expect(errorsFor("plugin.json", { ...good, name: "demo" }), `Input: ${JSON.stringify(good)}`).toEqual([]);
    expect(errorsFor("plugin.json", { ...bad, name: "demo" }).join(), `Input: ${JSON.stringify(bad)}`).toContain(`plugin.json: ${field} must be`);
  }
  errorsFor("plugin.json", { name: "demo" });
  const entries = Array.from({ length: RUNS }, () => make([...plugin, ...entry]));
  expect(market(entries.map((e) => e.good))).toEqual([]);
  const errors = new Set(market(entries.map((e) => e.bad)).map((e) => e.replace(/ must be [\s\S]*/, "")));
  entries.forEach(({ bad, field }, i) => expect(errors.has(`marketplace.json: plugins[${i}].${field}`), `Input: ${field} in ${JSON.stringify(bad)}`).toBe(true));
});

it("rule 4: no email address, user name, password or token in package.json or in a kept plugin.json gets into the three public files", () => {
  const kit = path.join(dir, "kit");
  const written = (): string => ["plugin.json", "marketplace.json", "manifest.json"].map((f) => fs.readFileSync(path.join(kit, ".claude-plugin", f), "utf-8")).join();
  for (let i = 0; i < RUNS; i++) {
    const [user, secret] = [`Zq${chars(6, "abcXYZ019")}`, `qZ${chars(6, "abcXYZ019")}${pick(["", ":", "@", "=", "%40"])}${chars(3, "xyz")}`];
    const mail = `${user}@example.com`;
    const address = pick([`https://${user}:${secret}@h.example/a/kit`, `https://${secret}@h.example/a/kit`, `HTTPS://${user}:${secret}@h.example/a/kit#readme`, `https://h.example/a/kit`, `mailto:${mail}`]);
    const repository = pick([`git+https://${user}:${secret}@h.example/a/kit.git`, `https://x-access-token:${secret}@h.example/a/kit`, `ssh://${user}:${secret.replace("@", "")}@h.example:2222/a/kit.git`, "git@h.example:a/kit.git", "git+ssh://git@h.example/a/kit.git"]);
    const author = pick<unknown>([mail, `Ada <${mail}> (${address})`, { name: "Ada", email: mail, url: address }, { name: `Ada (${mail})`, url: mail }, { name: mail, url: address }]);
    const pkg = { name: "kit", author, homepage: pick([address, mail, undefined]), repository: int(2) ? repository : { type: "git", url: repository } };
    fs.rmSync(kit, { recursive: true, force: true });
    fs.mkdirSync(path.join(kit, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(path.join(kit, "package.json"), JSON.stringify(pkg));
    const { plugin } = buildPlugin(kit).claude;
    for (const part of [user, secret, mail]) expect(written().includes(part), `${part} shows. Input: ${JSON.stringify(pkg)}`).toBe(false);
    expect(plugin.repository, `Input: ${JSON.stringify(pkg)}`).toBe("https://h.example/a/kit");
  }
});

it("rule 5: a build changes no file that a person wrote, unless force is set, and a dry run changes none at all", () => {
  const kit = path.join(dir, "kept");
  const names = ["plugin.json", "marketplace.json", "manifest.json"];
  for (let i = 0; i < RUNS; i++) {
    const own = pick([{}, { name: "mine" }, { manifest_version: 3, name: "mine" }, { name: "mine", owner: { name: "Ada" }, plugins: [] }, [], 5, null].map((v) => JSON.stringify(v)).concat("", "{ not json", "# mine"));
    const before = new Map(names.filter(() => int(2)).map((n) => [n, int(4) ? own : `${own} `]));
    fs.rmSync(kit, { recursive: true, force: true });
    fs.mkdirSync(path.join(kit, ".claude-plugin"), { recursive: true });
    const file = (n: string): string => path.join(kit, ".claude-plugin", n);
    for (const [n, body] of before) fs.writeFileSync(file(n), body);
    const dry = int(3) === 0;
    const { written, kept } = buildPlugin(kit, { dry }).claude;
    const input = `Input: ${JSON.stringify([...before])}, dry ${dry}`;
    for (const [n, body] of before) expect(fs.readFileSync(file(n), "utf-8"), input).toBe(body);
    if (dry) expect(fs.readdirSync(path.join(kit, ".claude-plugin")).length, input).toBe(before.size);
    else expect([written.sort(), kept.sort()], input).toEqual([names.filter((n) => !before.has(n)).sort(), [...before.keys()].sort()]);
    if (!dry) expect(buildPlugin(kit).claude.written.includes("manifest.json"), input).toBe(!before.has("manifest.json")); // its own inventory is replaced
  }
});
