import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { test } from "node:test";

const tasks = readFileSync(
  new URL("../home/dot_config/mise/tasks/checks.toml", import.meta.url),
  "utf8",
);
const [, script] = tasks.match(/\["check:agents"\][^[]*?run = '''\n([\s\S]*?)'''/);

test("limits project AGENTS.md files to 400 words", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "check-agents-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const check = (path = ".") =>
    spawnSync("sh", ["-c", script], {
      cwd: join(directory, path),
      encoding: "utf8",
      env: { ...env, GIT_CEILING_DIRECTORIES: tmpdir() },
    });
  const write = (path, words) => {
    mkdirSync(join(directory, path), { recursive: true });
    writeFileSync(join(directory, path, "AGENTS.md"), "word ".repeat(words));
    execFileSync("git", ["add", "--all"], { cwd: directory });
  };

  assert.equal(check().status, 128, "outside a repository");
  execFileSync("git", ["init", "--quiet"], { cwd: directory });
  assert.equal(check().status, 0, "without AGENTS.md");
  write(".", 400);
  write("global", 401);
  assert.equal(check().status, 0);
  assert.equal(check("global").status, 0, "inside global");
  write("with spaces/nested", 401);
  const result = check();
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "with spaces/nested/AGENTS.md has 401 words; the limit is 400.\n");
});
