import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const hook = fileURLToPath(
  new URL("../home/dot_agents/hooks/executable_claude-tool-results", import.meta.url),
);

test("only the session's own tool-results path becomes its real path, without a decision", (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "claude-tool-results-")));
  t.after(() => rmSync(home, { recursive: true }));
  const real = join(home, ".claude/projects");
  const linked = join(home, "profile/projects");
  for (const session of ["own", "other"])
    mkdirSync(join(real, "project", session, "tool-results"), { recursive: true });
  mkdirSync(join(home, "profile"));
  symlinkSync(real, linked);

  const run = (command, projects = linked, session = "own") => {
    const output = execFileSync("bash", [hook], {
      encoding: "utf8",
      input: JSON.stringify({
        tool_input: { command, description: "Read" },
        transcript_path: join(projects, `project/${session}.jsonl`),
      }),
    });
    return output && JSON.parse(output);
  };
  const read = (projects, path) => `sed -n '$p' "${projects}/project/${path}" | head -5`;

  // No permissionDecision, so Claude Code still applies its own checks.
  assert.deepEqual(run(read(linked, "own/tool-results/a.txt")), {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      updatedInput: { command: read(real, "own/tool-results/a.txt"), description: "Read" },
    },
  });
  for (const path of ["other/tool-results/a.txt", "own.jsonl", "own/subagents/a.jsonl"])
    assert.equal(run(read(linked, path)), "", path);
  assert.equal(run(`cat ${home}/profile/settings.json`), "");
  // Sessions without a symlink or any saved output are left alone.
  assert.equal(run(read(real, "own/tool-results/a.txt"), real), "");
  assert.equal(run(read(linked, "new/tool-results/a.txt"), linked, "new"), "");
});
