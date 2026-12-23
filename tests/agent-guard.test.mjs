import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { env } from "node:process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const guard = fileURLToPath(
  new URL("../home/dot_agents/hooks/executable_agent-guard", import.meta.url),
);
// A synthetic token in GitHub's personal access token format.
const token = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2).slice(0, 36)}`;
const bifrostKey = `sk-bf-${"a1B2c3D4".repeat(4)}`;
const which = (tool) =>
  execFileSync("bash", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim();
const bash = which("bash");
const run = (args, input, environment = env) =>
  execFileSync(bash, [guard, ...args], { encoding: "utf8", env: environment, input });
const post = (stdout, environment) =>
  run(["post", "claude"], JSON.stringify({ tool_response: { stdout } }), environment);

test("pre blocks dotenv files but not code that reads the environment", () => {
  const pre = (command) => run(["pre"], JSON.stringify({ tool_input: { command } }));
  for (const command of ["cat .env", "cat ./.env.local.bak", "less app/cloudflared.env"])
    assert.throws(() => pre(command), { status: 2 }, command);
  for (const command of ["node -e 'process.env.HOME'", "kubectl get -o jsonpath='{.env}'"])
    assert.equal(pre(command), "", command);
});

test("pre blocks agent configs that hold credentials but not their chezmoi sources", () => {
  const pre = (command) => run(["pre"], JSON.stringify({ tool_input: { command } }));
  for (const command of [
    "chezmoi cat ~/.claude.json | grep -A2 actual_budget",
    "grep -n mcp ~/.config/opencode/opencode.json",
    "jq .mcpServers ~/.claude.json",
    'cat < "$HOME/.config/opencode/opencode.json"',
    'echo "$(cat ~/.claude.json)"',
    "bash -lc 'cat ~/.claude.json'",
    "jq --rawfile config ~/.claude.json '$config' /tmp/example.json",
    "cat ~/.gemini/config/mcp_config.json",
    "cat ~/.config/crush/crushrc",
    "cat ~/.config/opencode/plugins/bifrost-models.js",
    "cat ~/.config/fnox/service-account.toml",
    "git status && cat ~/.claude.json",
  ])
    assert.throws(() => pre(command), { status: 2 }, command);
  for (const command of [
    "cat home/dot_config/opencode/modify_private_opencode.json",
    "cat home/dot_config/opencode/plugins/private_bifrost-models.js.tmpl",
    "cat home/dot_config/crush/private_crushrc.tmpl",
    "cat home/dot_gemini/config/modify_private_mcp_config.json",
    "cat home/dot_config/fnox/config.toml.tmpl",
    "jq .hooks ~/.claude/settings.json",
    "cat <<'EOF'\ncat ~/.config/opencode/opencode.json\nprintenv\nEOF",
    "jq 'select(.path == \"~/.config/opencode/opencode.json\")' /tmp/example.json",
    "jq '.env' /tmp/example.json",
    "cat .env.example",
  ])
    assert.equal(pre(command), "", command);
});

test("pre checks environment and credential commands", () => {
  const pre = (command) => run(["pre"], JSON.stringify({ tool_input: { command } }));
  for (const command of [
    "printenv HOME ORCA_CLI_COMMAND ORCA_DEV_REPO_ROOT",
    "git status && env | cut -d= -f1",
    "env DEBUG=1 git status",
    "op item get Example",
    'env NAME="two words" git status',
  ])
    assert.equal(pre(command), "", command);
  for (const command of [
    "env",
    "env | sort",
    "env | cut -d= -f2",
    "env > /tmp/example | cut -d= -f1",
    "env --null",
    "env 2>/dev/null",
    "if true; then env; fi",
    "printenv",
    "printenv --null",
    "printenv HOME ORCA_AGENT_HOOK_TOKEN",
    "env DEBUG=1 fnox get EXAMPLE",
    "op read placeholder",
    "op inject -i template",
    "command op item get Example --reveal",
    "op item get Example --fields=value",
    "security find-generic-password -s Example -w",
  ])
    assert.throws(() => pre(command), { status: 2 }, command);
});

test("pre checks inline programs and indirect command arguments", () => {
  const pre = (command) => run(["pre"], JSON.stringify({ tool_input: { command } }));
  for (const command of [
    "python3 -c 'from pathlib import Path; print((Path.home() / \".claude.json\").read_text())'",
    'node -e \'console.log(require("fs").readFileSync(".claude.json", "utf8"))\'',
    'node -p \'require("fs").readFileSync(".claude.json", "utf8")\'',
    "deno eval 'console.log(Deno.readTextFileSync(\".claude.json\"))'",
    "bun -e 'console.log(await Bun.file(\".claude.json\").text())'",
    "ruby -e 'puts File.read(\".claude.json\")'",
    'perl -E \'open my $fh, "<", ".claude.json"; print <$fh>\'',
    'perl -e \'open my $fh, "<", ".claude.json"; print <$fh>\'',
    "deno eval --ext=ts 'console.log(Deno.readTextFileSync(\".claude.json\"))'",
    "awk 'BEGIN { getline line < \".claude.json\"; print line }'",
    "sed -n '1r .claude.json' /tmp/example",
    "xargs -I {} sh -c 'cat ~/.claude.json'",
    "find . -exec sh -c 'cat ~/.claude.json' \\;",
  ])
    assert.throws(() => pre(command), { status: 2, stderr: /would expose a secret/ }, command);
  assert.equal(pre("python3 -c 'print(\"hello\")'"), "");
});

test("pre blocks globs whose literal stems name protected files", () => {
  const pre = (command) => run(["pre"], JSON.stringify({ tool_input: { command } }));
  for (const command of [
    'cat "$HOME"/.kube/config*',
    "head ~/.claude.json?",
    "cat < .env[0-9]",
    "cat */.env",
  ])
    assert.throws(() => pre(command), { status: 2, stderr: /would expose a secret/ }, command);
  assert.equal(pre("cat config*.toml"), "");
});

test("pre checks protected paths assigned to shell variables", () => {
  const pre = (command) => run(["pre"], JSON.stringify({ tool_input: { command } }));
  for (const command of [
    'CFG="$HOME/.claude.json"; grep x "$CFG"',
    'export CFG=~/.claude.json; grep x "$CFG"',
    'declare "CFG=$HOME/.claude.json"; grep x "$CFG"',
    'f() { local CFG=~/.claude.json; grep x "$CFG"; }; f',
    'readonly CFG=~/.claude.json; grep x "$CFG"',
    'typeset CFG=~/.claude.json; grep x "$CFG"',
    'builtin export CFG=~/.claude.json; grep x "$CFG"',
  ])
    assert.throws(() => pre(command), { status: 2, stderr: /would expose a secret/ }, command);
  assert.equal(pre('CFG=example.json; grep x "$CFG"'), "");
});

test("pre blocks any mention of a protected path or command outside literal text", () => {
  const pre = (command) => run(["pre"], JSON.stringify({ tool_input: { command } }));
  for (const command of [
    'cat "$(echo ~/.claude.json)"',
    "ls -l ~/.claude.json",
    "printf '%s\\n' 'fnox get EXAMPLE'",
    "cat <<'EOF' > .env\nexample\nEOF",
    "cat <<'EOF'\nexample\nEOF\ncat .env",
  ])
    assert.throws(() => pre(command), { status: 2, stderr: /would expose a secret/ }, command);
});

test("pre limits Apple Notes to AppleScript scoped to the Notes folder", () => {
  const pre = (command) => run(["pre"], JSON.stringify({ tool_input: { command } }));
  for (const command of [
    `osascript -e 'tell application "Notes" to get name of notes of folder "Notes"'`,
    `osascript <<'EOF'\ntell folder "Notes" of account "iCloud" of application "Notes"\nmake new note with properties {name:"Idea"}\nend tell\nEOF`,
  ])
    assert.equal(pre(command), "", command);
  for (const command of [
    `osascript -e 'tell application "Notes" to count notes'`,
    `osascript -e 'tell application "Notes" to get name of every folder'`,
    `osascript -e 'tell application "Notes" to get notes of folder "Diary"'`,
    `osascript -e 'tell application "Notes" to get body of note id "x" of folder "Notes"'`,
    `osascript <<'EOF'\ntell application "Notes" to get notes of folder "Notes" of default account\nEOF`,
    `osascript -l JavaScript -e 'Application("Notes").folders.byName("Notes").notes()'`,
    `sqlite3 ~/Library/Group\\ Containers/group.com.apple.notes/NoteStore.sqlite .tables`,
  ])
    assert.throws(() => pre(command), { status: 2, stderr: /Apple Notes/ }, command);
  assert.throws(
    () =>
      run(
        ["pre"],
        JSON.stringify({
          tool_input: {
            file_path: "/Users/x/Library/Group Containers/group.com.apple.notes/NoteStore.sqlite",
          },
        }),
      ),
    { status: 2 },
  );
});

test("Antigravity receives a decision for shell, read and search tools", () => {
  const pre = (name, args) =>
    JSON.parse(run(["pre", "antigravity"], JSON.stringify({ toolCall: { name, args } })));
  assert.equal(pre("run_command", { CommandLine: "cat .env" }).decision, "deny");
  assert.equal(pre("read_file", { Path: "/project/.env" }).decision, "deny");
  assert.equal(
    pre("read_file", { Path: "/Users/example/.gemini/config/mcp_config.json" }).decision,
    "deny",
  );
  assert.equal(pre("view_file", { AbsolutePath: "/project/.env" }).decision, "deny");
  assert.equal(pre("grep_search", { SearchPath: "/project/.env" }).decision, "deny");
  assert.equal(pre("run_command", { CommandLine: "git status" }).decision, "allow");
});

test("post redacts secrets in place and passes clean output through", () => {
  const redacted = JSON.parse(post(`token=${token}`));
  assert.deepEqual(redacted.hookSpecificOutput.updatedToolOutput, { stdout: "token=[REDACTED]" });
  const bearer = JSON.parse(post(`Authorization = "Bearer ${bifrostKey}"`));
  assert.equal(
    bearer.hookSpecificOutput.updatedToolOutput.stdout,
    'Authorization = "Bearer [REDACTED]"',
  );
  const phrase = Array(24).fill("example").join(" ");
  assert.equal(
    JSON.parse(post(`atuin store rekey ${phrase}`)).hookSpecificOutput.updatedToolOutput.stdout,
    "atuin store rekey [REDACTED]",
  );
  assert.equal(post("nothing to see"), "");
  const mcp = (tool_response) =>
    run(
      ["post", "claude"],
      JSON.stringify({ tool_name: "mcp__home_assistant__call", tool_response }),
    );
  const content = [{ type: "text", text: JSON.stringify({ password: token, schedule: "daily" }) }];
  assert.deepEqual(JSON.parse(mcp(content)).hookSpecificOutput.updatedMCPToolOutput, [
    { type: "text", text: '{"password":"[REDACTED]","schedule":"daily"}' },
  ]);
  assert.equal(mcp({ result: "nothing to see" }), "");
  const crushRedacted = JSON.parse(
    run(["post", "crush"], JSON.stringify({ tool_name: "bash", tool_response: `token=${token}` })),
  );
  assert.equal(crushRedacted.updated_output, "token=[REDACTED]");
  assert.match(crushRedacted.context, /redacted a secret/);
  assert.equal(
    run(["post", "crush"], JSON.stringify({ tool_name: "bash", tool_response: "nothing to see" })),
    "",
  );
  assert.equal(run(["scrub"], JSON.stringify({ content: "nothing to see\n" })), "");
  assert.deepEqual(
    JSON.parse(
      run(["scrub"], JSON.stringify({ content: [{ text: `token=${token}\n` }], count: 1 })),
    ),
    { content: [{ text: "token=[REDACTED]\n" }], count: 1 },
  );
});

test("output is withheld when gitleaks cannot scan it", () => {
  // Expose only the tools the guard needs besides gitleaks.
  const bin = mkdtempSync(join(tmpdir(), "agent-guard-"));
  try {
    for (const tool of ["cat", "jq"]) symlinkSync(which(tool), join(bin, tool));
    const environment = { ...env, PATH: bin };
    const withheld = JSON.parse(post(`token=${token}`, environment)).hookSpecificOutput;
    assert.match(withheld.updatedToolOutput.stdout, /withheld/);
    assert.match(withheld.additionalContext, /could not scan/);
    const crushWithheld = JSON.parse(
      run(
        ["post", "crush"],
        JSON.stringify({ tool_name: "bash", tool_response: `token=${token}` }),
        environment,
      ),
    );
    assert.match(crushWithheld.updated_output, /withheld/);
    assert.match(crushWithheld.context, /could not scan/);
    assert.match(
      JSON.parse(run(["scrub"], JSON.stringify(`token=${token}`), environment)),
      /withheld/,
    );
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});

const source = fileURLToPath(new URL("..", import.meta.url));
test("claude manages only its guard commands in hook groups", (t) => {
  const path = ".claude/settings.json";
  const matcher = "Bash|Read|Grep";
  const postMatcher = ".*";
  const destination = mkdtempSync(join(tmpdir(), "agent-guard-apply-"));
  t.after(() => rmSync(destination, { force: true, recursive: true }));
  const target = join(destination, path);
  mkdirSync(dirname(target));
  const apply = () => {
    execFileSync(
      "chezmoi",
      [
        "--source",
        source,
        "--destination",
        destination,
        "--config",
        "/dev/null",
        "--config-format",
        "toml",
        "--cache",
        join(destination, "cache"),
        "--persistent-state",
        join(destination, "state.boltdb"),
        "--override-data",
        JSON.stringify({ chezmoi: { os: "darwin" } }),
        "apply",
        "--exclude",
        "externals",
        target,
      ],
      { stdio: "pipe" },
    );
    return readFileSync(target, "utf8");
  };
  const command = (value) => ({ type: "command", command: value });
  const pre = command("$HOME/.agents/hooks/agent-guard pre");
  const post = command("$HOME/.agents/hooks/agent-guard post claude");
  const separate = {
    matcher: "Bash",
    hooks: [command("$HOME/.agents/hooks/agent-guard-metrics")],
  };
  const mixed = {
    matcher: "Read",
    hooks: [
      command("echo before"),
      pre,
      { type: "prompt", prompt: "Check the result" },
      command("echo after"),
    ],
  };
  const stop = [{ hooks: [command("$HOME/.agents/hooks/cleanup")] }];
  writeFileSync(
    target,
    JSON.stringify({
      hooks: {
        PreToolUse: [separate, mixed, { matcher, hooks: [pre] }],
        PostToolUse: [{ matcher: postMatcher, hooks: [post] }],
        Stop: stop,
      },
    }),
  );
  const output = apply();
  assert.deepEqual(JSON.parse(output).hooks, {
    PreToolUse: [
      { matcher, hooks: [pre] },
      separate,
      { matcher: mixed.matcher, hooks: mixed.hooks.filter((hook) => hook !== pre) },
    ],
    PostToolUse: [{ matcher: postMatcher, hooks: [post] }],
    Stop: stop,
  });
  assert.equal(apply(), output);
});
