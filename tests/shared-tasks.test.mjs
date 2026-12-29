import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { test } from "node:test";

const script = (file, task) =>
  readFileSync(new URL(`../home/dot_config/mise/tasks/${file}.toml`, import.meta.url), "utf8")
    .split(`["${task}"]\n`)[1]
    .match(/^run = (?:'''\n([\s\S]*?)'''|'(.*)')/m)
    .slice(1)
    .find(Boolean);

const repository = (t) => {
  const directory = mkdtempSync(join(tmpdir(), "shared-tasks-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const git = (...args) =>
    execFileSync("git", args, { cwd: directory, encoding: "utf8", stdio: "pipe" });
  git("init", "--quiet");
  return {
    git,
    run: (file, task) =>
      spawnSync("sh", ["-c", script(file, task)], { cwd: directory, encoding: "utf8", env }),
    write: (path, content) => writeFileSync(join(directory, path), content),
  };
};

test("check:staged checks the formatting of staged content only", (t) => {
  const { git, run, write } = repository(t);
  write("data.json", '{ "a": 1 }\n');
  // Mise formats its own configuration.
  write(".mise.toml", '[tools]\nnode   =   "latest"\n');
  git("add", "--all");
  write("data.json", '{"a":1}\n');
  write("untracked.json", '{"a":1}\n');
  const formatted = run("checks", "check:staged");
  assert.equal(formatted.status, 0, formatted.stderr);

  git("add", "data.json");
  write("data.json", '{ "a": 1 }\n');
  const unformatted = run("checks", "check:staged");
  assert.equal(unformatted.status, 1);
  assert.match(unformatted.stdout + unformatted.stderr, /data\.json/);
});

test("check:secrets finds private keys in tracked files only", (t) => {
  const { git, run, write } = repository(t);
  const label = "PRIVATE KEY";
  const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n".repeat(4);
  write("key.txt", `-----BEGIN ${label}-----\n${body}-----END ${label}-----\n`);
  const untracked = run("checks", "check:secrets");
  assert.equal(untracked.status, 0, untracked.stderr);
  git("add", "--all");
  assert.equal(run("checks", "check:secrets").status, 1);
});

test("check:whitespace finds merge conflict markers", (t) => {
  const { git, run, write } = repository(t);
  write("notes.txt", `${"<".repeat(7)} HEAD\nours\n`);
  git("add", "--all");
  const result = run("checks", "check:whitespace");
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /leftover conflict marker/);
});

test("hook tasks work in repositories without Hk", (t) => {
  const { git, run } = repository(t);
  const check = run("hooks", "hooks:check");
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /skipping/);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const install = run("hooks", "hooks:install");
    assert.equal(install.status, 0, install.stderr);
  }
  assert.equal(
    git("config", "--local", "--get-all", "hook.check-staged.command"),
    "mise run --quiet check:staged\n",
  );
  assert.equal(git("config", "--local", "--get-all", "hook.check-staged.event"), "pre-commit\n");
});
