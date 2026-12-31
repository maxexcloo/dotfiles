import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { test } from "node:test";
import { render } from "./helpers.mjs";

const script = render(".chezmoiscripts/run_onchange_after_sync-claude-skills.sh.tmpl");

test("prunes only broken links to shared skills", (t) => {
  const home = mkdtempSync(join(tmpdir(), "skills-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const skills = join(home, ".agents/skills");
  const claude = join(home, ".claude/skills");
  const antigravity = join(home, ".gemini/config/skills");
  const sync = () => execFileSync("sh", ["-c", script], { env: { ...env, HOME: home } });
  mkdirSync(join(skills, "kept"), { recursive: true });
  writeFileSync(join(skills, "kept/SKILL.md"), "");

  // Hosts without Antigravity have no skills directory to prune.
  sync();
  assert.deepEqual(readdirSync(claude), ["kept"]);

  mkdirSync(antigravity, { recursive: true });
  symlinkSync(join(skills, "removed"), join(claude, "removed"));
  symlinkSync("../../../.agents/skills/kept", join(antigravity, "kept"));
  symlinkSync("../../../.agents/skills/removed", join(antigravity, "removed"));
  symlinkSync(join(skills, "removed"), join(antigravity, "removed-absolute"));
  symlinkSync("../../elsewhere/removed", join(antigravity, "unrelated"));
  mkdirSync(join(antigravity, "local"));
  sync();
  assert.deepEqual(readdirSync(claude), ["kept"]);
  assert.deepEqual(readdirSync(antigravity).sort(), ["kept", "local", "unrelated"]);
});
