import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../.github/actions/deploy-kubelab/deploy.sh", import.meta.url),
);

// Logs each call, and reads one line of GH_STATES per `gh pr view`, repeating the last.
const gh = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$GH_LOG"
case "$*" in
  *"--method GET"*) echo "$GH_OPEN_PR" ;;
  *"--method POST"*) echo 12 ;;
  "pr merge"*) exit "$GH_MERGE_STATUS" ;;
  "pr view"*)
    head -n 1 "$GH_STATES"
    if [ "$(wc -l < "$GH_STATES")" -gt 1 ]; then sed -i 1d "$GH_STATES"; fi
    ;;
esac
`;

const release = (repository, tag) =>
  `image:\n  repository: ${repository}\n  tag: ${tag}\nprobes: {}\n`;

const files = {
  "apps/agent.yaml": release("ghcr.io/example/app-agent", "2026.1.2-3"),
  "apps/app.yaml": release("ghcr.io/example/app", "2026.1.2-9"),
  "tests/sample.py": release("ghcr.io/example/app", "2030.1.1-1"),
};

const kubelab = (t, extraFiles = {}) => {
  const directory = mkdtempSync(join(tmpdir(), "deploy-kubelab-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const path = (...parts) => join(directory, ...parts);
  const remote = path("remotes/maxexcloo/kubelab.git");
  const gitEnv = {
    ...env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_KEY_0: `url.file://${path("remotes")}/.insteadOf`,
    GIT_CONFIG_VALUE_0: "https://github.com/",
  };
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8", env: gitEnv, stdio: "pipe" });

  for (const folder of ["bin", "runner", "seed/apps", "seed/tests"]) {
    mkdirSync(path(folder), { recursive: true });
  }
  writeFileSync(path("bin/gh"), gh, { mode: 0o755 });
  writeFileSync(path("bin/sleep"), "#!/bin/sh\n", { mode: 0o755 });
  for (const [file, content] of Object.entries({ ...files, ...extraFiles })) {
    writeFileSync(path("seed", file), content);
  }
  git("init", "--bare", "--initial-branch=main", "--quiet", remote);
  const seed = (...args) =>
    git("-C", path("seed"), "-c", "user.email=test@example.com", "-c", "user.name=Test", ...args);
  seed("init", "--initial-branch=main", "--quiet");
  seed("add", "--all");
  seed("commit", "--message", "Seed", "--quiet");
  seed("push", "--quiet", remote, "main");

  return {
    branches: () => git("-C", remote, "branch", "--format=%(refname:short)").trim().split("\n"),
    deploy: ({ states = ["MERGED CLEAN"], ...inputs } = {}) => {
      for (const file of ["log", "output"]) {
        writeFileSync(path(file), "");
      }
      writeFileSync(path("states"), `${states.join("\n")}\n`);
      const result = spawnSync(script, {
        encoding: "utf8",
        env: {
          ...gitEnv,
          BODY: "",
          BRANCH: "",
          EXTRA_IMAGES: "",
          GH_LOG: path("log"),
          GH_MERGE_STATUS: "0",
          GH_OPEN_PR: "",
          GH_STATES: path("states"),
          GH_TOKEN: "stub",
          GITHUB_OUTPUT: path("output"),
          GITHUB_REPOSITORY: "example/app",
          GITHUB_SHA: "0123456789abcdef",
          IMAGE: "ghcr.io/example/app",
          PATH: `${path("bin")}:${env.PATH}`,
          RUNNER_TEMP: path("runner"),
          TITLE: "",
          VERSION: "2026.1.2-10",
          WAIT: "true",
          ...inputs,
        },
      });
      assert.deepEqual(readdirSync(path("runner")), [], "the clone is removed");
      return {
        ...result,
        calls: readFileSync(path("log"), "utf8").trim().split("\n").filter(Boolean),
        output: readFileSync(path("output"), "utf8"),
      };
    },
    git: (...args) => git("-C", remote, ...args),
    show: (file, branch = "app-release") => git("-C", remote, "show", `${branch}:${file}`),
  };
};

test("updates the image through a new pull request and waits for it to merge", (t) => {
  const { deploy, git, show } = kubelab(t);
  const { calls, output, status, stderr } = deploy({
    states: ["OPEN BLOCKED", "OPEN CLEAN", "MERGED UNKNOWN"],
  });
  assert.equal(status, 0, stderr);
  assert.equal(output, "changed=true\npr=12\n");
  assert.equal(show("apps/app.yaml"), release("ghcr.io/example/app", "2026.1.2-10"));
  assert.equal(show("apps/agent.yaml"), files["apps/agent.yaml"]);
  assert.equal(show("tests/sample.py"), files["tests/sample.py"]);
  assert.equal(
    git("log", "-1", "--format=%an <%ae> %s", "app-release").trim(),
    "github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com> Deploy app 2026.1.2-10",
  );
  const view =
    'pr view 12 --repo maxexcloo/kubelab --json mergeStateStatus,state --jq .state + " " + .mergeStateStatus';
  assert.deepEqual(calls, [
    "api repos/maxexcloo/kubelab/pulls --method GET -f head=maxexcloo:app-release --jq .[0].number // empty",
    "api repos/maxexcloo/kubelab/pulls --method POST -f base=main -f body=Deploy ghcr.io/example/app:2026.1.2-10 from example/app@0123456. -f head=app-release -f title=Deploy app 2026.1.2-10 --jq .number",
    "pr merge 12 --repo maxexcloo/kubelab --auto --squash",
    view,
    view,
    "pr merge 12 --repo maxexcloo/kubelab --squash",
    view,
  ]);
});

test("updates extra images in the same pull request", (t) => {
  const { deploy, show } = kubelab(t);
  const { status, stderr } = deploy({
    EXTRA_IMAGES: "\n  ghcr.io/example/app-agent=2026.1.2-8\n\n",
  });
  assert.equal(status, 0, stderr);
  assert.equal(show("apps/app.yaml"), release("ghcr.io/example/app", "2026.1.2-10"));
  assert.equal(show("apps/agent.yaml"), release("ghcr.io/example/app-agent", "2026.1.2-8"));
});

test("finds tags by structure and leaves the rest of each file alone", (t) => {
  const manifest = (tag) => `# First document
kind: Namespace
---
defaults: &defaults { a: 1 }
spec: { <<: *defaults, image: { repository: ghcr.io/example/app, tag: ${tag} } }
other:
  # The tag can come first, be quoted or follow a comment.
  - tag: "${tag}" # Deployed by CI

    repository: "ghcr.io/example/app"
  - repository: ghcr.io/example/app
    # Pinned
    tag: ${tag}
  - repository: ghcr.io/example/app
  - repository: ghcr.io/example/app-agent
    tag: 2026.1.2-3
text: |
  repository: ghcr.io/example/app
  tag: 2026.1.2-1
`;
  const { deploy, show } = kubelab(t, { "apps/mixed.yaml": manifest("2026.1.2-9") });
  const { status, stderr } = deploy();
  assert.equal(status, 0, stderr);
  assert.equal(show("apps/mixed.yaml"), manifest("2026.1.2-10"));
});

test("replaces the branch and details of an open pull request", (t) => {
  const { deploy, show } = kubelab(t);
  assert.equal(deploy({ BRANCH: "release", WAIT: "false" }).status, 0);
  const { calls, output, status, stderr } = deploy({
    BODY: "Body",
    BRANCH: "release",
    GH_MERGE_STATUS: "1",
    GH_OPEN_PR: "7",
    TITLE: "Title",
    VERSION: "2026.1.2-11",
    WAIT: "false",
  });
  assert.equal(status, 0, stderr);
  assert.equal(output, "changed=true\npr=7\n");
  assert.equal(show("apps/app.yaml", "release"), release("ghcr.io/example/app", "2026.1.2-11"));
  assert.deepEqual(calls.slice(1), [
    "api repos/maxexcloo/kubelab/pulls/7 --method PATCH -f body=Body -f title=Title --silent",
    "pr merge 7 --repo maxexcloo/kubelab --auto --squash",
  ]);
});

test("changes nothing when Kubelab deploys the version or a newer one", (t) => {
  const { branches, deploy } = kubelab(t);
  for (const VERSION of ["2026.1.2-9", "2026.1.2-8"]) {
    const { calls, output, status, stdout } = deploy({ VERSION });
    assert.equal(status, 0);
    assert.match(stdout, /^::notice::.*already deploys ghcr\.io\/example\/app:2026\.1\.2-9/);
    assert.equal(output, "changed=false\npr=\n");
    assert.deepEqual(calls, []);
  }
  assert.deepEqual(branches(), ["main"]);
});

test("fails before pushing when an input is missing, malformed or unknown to Kubelab", (t) => {
  const { branches, deploy } = kubelab(t);
  for (const [inputs, message] of [
    [{ GH_TOKEN: "" }, /token input is empty/],
    [{ VERSION: "" }, /version input is empty/],
    [{ IMAGE: "" }, /isn't a repository=tag pair/],
    [{ EXTRA_IMAGES: "ghcr.io/example/app-agent" }, /isn't a repository=tag pair/],
    [{ EXTRA_IMAGES: "ghcr.io/example/app-agent=" }, /isn't a repository=tag pair/],
    [{ IMAGE: "ghcr.io/example/other" }, /has no tag for ghcr\.io\/example\/other\./],
    [{ EXTRA_IMAGES: "ghcr.io/example/other=1" }, /has no tag for ghcr\.io\/example\/other\./],
    // Dots match literally.
    [{ IMAGE: "ghcr.io/example/a.p" }, /has no tag for ghcr\.io\/example\/a\.p\./],
  ]) {
    const { calls, output, status, stdout } = deploy(inputs);
    assert.equal(status, 1);
    assert.match(stdout, /^::error::/);
    assert.match(stdout, message);
    assert.equal(output, "");
    assert.deepEqual(calls, []);
  }
  assert.deepEqual(branches(), ["main"]);
});

test("fails when the pull request closes or doesn't merge in time", (t) => {
  const { deploy } = kubelab(t);
  const closed = deploy({ states: ["OPEN BLOCKED", "CLOSED UNKNOWN"] });
  assert.equal(closed.status, 1);
  assert.match(closed.stdout, /maxexcloo\/kubelab#12 was closed/);
  assert.equal(closed.output, "changed=true\npr=12\n");

  const late = deploy({ states: ["OPEN BLOCKED"] });
  assert.equal(late.status, 1);
  assert.match(late.stdout, /maxexcloo\/kubelab#12 hasn't merged after 10 minutes/);
});
