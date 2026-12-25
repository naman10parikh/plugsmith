/**
 * plugsmith/tests/block-description.test.ts
 *
 * The inventory must carry a real description, never the frontmatter fence.
 */

import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildPlugin } from "../src/builder.js";

function describeSkill(skillMd: string): string | undefined {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugsmith-desc-"));
  try {
    fs.mkdirSync(path.join(dir, "skills", "one"), { recursive: true });
    fs.writeFileSync(path.join(dir, "skills", "one", "SKILL.md"), skillMd);
    return buildPlugin(dir, true).manifest.skills[0]?.description;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("skill descriptions", () => {
  it("reads a block description, and skips the frontmatter when there is none", () => {
    expect(describeSkill("---\ndescription: >\n  Use when testing\n  two lines.\nname: one\n---\n# one\n")).toBe("Use when testing two lines.");
    expect(describeSkill("---\nname: one\ndescription: |-\n  Use when testing.\n---\n# one\n")).toBe("Use when testing.");
    expect(describeSkill("---\nname: one\n---\n# One skill\n")).toBe("One skill");
  });
});
