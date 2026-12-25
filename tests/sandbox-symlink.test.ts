/**
 * plugsmith/tests/sandbox-symlink.test.ts
 *
 * The clean room uploads only what git tracks. Git tracks a symlink, not its target, so a link to an untracked file
 * must not carry that file's contents along. No sandbox is started.
 */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { trackedFiles } from "../src/sandbox.js";

describe("trackedFiles", () => {
  it("leaves out a tracked symlink whose target git does not track", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-links-"));
    try {
      const repo = path.join(dir, "repo");
      fs.mkdirSync(repo);
      fs.writeFileSync(path.join(dir, "private.md"), "outside the repository\n");
      fs.writeFileSync(path.join(repo, "a.md"), "tracked\n");
      fs.writeFileSync(path.join(repo, "built.md"), "not tracked\n");
      fs.symlinkSync("a.md", path.join(repo, "to-tracked.md"));
      fs.symlinkSync("built.md", path.join(repo, "to-untracked.md"));
      fs.symlinkSync(path.join("..", "private.md"), path.join(repo, "to-outside.md"));
      const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
      git("init", "-q");
      git("add", "a.md", "to-tracked.md", "to-untracked.md", "to-outside.md");

      expect(trackedFiles(repo)?.sort()).toEqual(["a.md", "to-tracked.md"]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
