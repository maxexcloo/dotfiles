import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const base = ["--source", root, "--config", "/dev/null", "--config-format", "toml"];
const execute = (args, { env = process.env, input = "" } = {}) =>
  execFileSync("chezmoi", [...base, ...args], { env, input, encoding: "utf8" });
const managed = (override) =>
  execute(["--override-data", JSON.stringify(override), "managed", "--include=all"])
    .trim()
    .split("\n")
    .filter(Boolean);
const render = (path, override, { env = process.env, input = "" } = {}) =>
  execute(
    [
      "--override-data",
      JSON.stringify(override),
      "execute-template",
      ...(input ? ["--with-stdin"] : []),
      "--file",
      join(root, "home", path),
    ],
    { env, input },
  );

test("work profile keeps shared tooling and guardrails without personal apps, secrets or homelab", () => {
  for (const os of ["darwin", "linux"]) {
    const entries = managed({ chezmoi: { os, hostname: "work-laptop" }, profile: "work" });
    assert.ok(entries.includes(".config/mise/config.toml"));
    assert.ok(entries.includes(".config/mise/conf.d/tools.toml"));
    assert.ok(entries.includes(`.config/mise/conf.d/${os === "darwin" ? "macos" : "linux"}.toml`));
    assert.ok(entries.includes(".agents/hooks/agent-guard"));
    assert.ok(entries.includes(".config/git/config"));
    assert.ok(entries.includes(".ssh/config"));
    for (const forbidden of [
      ".agents/skills/personal",
      ".chezmoiscripts/homelab-sync.sh",
      ".chezmoiscripts/orca-skills.sh",
      ".config/fnox/config.toml",
      ".config/mise/conf.d/macos-personal.toml",
      ".config/mise/conf.d/personal.toml",
      ".config/opencode/plugins/bifrost-models.js",
      ".local/bin/git-ssh-sign",
      ".pi/agent/extensions/bifrost-models.ts",
      "Projects/.stignore",
    ]) {
      assert.equal(entries.includes(forbidden), false, `${os}: ${forbidden}`);
    }
  }

  const workData = {
    chezmoi: { os: "darwin", hostname: "work-laptop" },
    profile: "work",
    gitEmail: "max@example.work",
    gitSigningKey: "",
  };
  const gitConfig = render("dot_config/git/config.tmpl", workData);
  assert.match(gitConfig, /email = max@example\.work/);
  assert.match(gitConfig, /\[include\]\npath = ~\/\.config\/git\/local/);
  assert.doesNotMatch(gitConfig, /git-ssh-sign|gpgsign/);

  const sshConfig = render("private_dot_ssh/config.tmpl", workData);
  assert.match(sshConfig, /Include ~\/\.ssh\/config\.d\/\*/);
  assert.doesNotMatch(sshConfig, /1Password|orbstack/i);

  const fishConfig = render("dot_config/fish/config.fish.tmpl", workData);
  assert.doesNotMatch(fishConfig, /OP_CONNECT_HOST|SSH_AUTH_SOCK|ORCA_USER_DATA_PATH/);

  const atuinConfig = render("dot_config/atuin/config.toml.tmpl", workData);
  assert.match(atuinConfig, /^auto_sync = false$/m);

  // Agent templates must not invoke fnox on work hosts and must prune Bifrost servers.
  const temp = mkdtempSync(join(tmpdir(), "dotfiles-work-nofnox-"));
  try {
    const fnox = join(temp, "fnox");
    writeFileSync(fnox, "#!/bin/sh\necho unexpected fnox >&2\nexit 99\n", { mode: 0o755 });
    const noFnoxEnv = { ...process.env, PATH: `${temp}:${process.env.PATH}` };
    const staleBifrost = {
      mcpServers: {
        home_assistant: { url: "https://bifrost.excloo.com/mcp/home-assistant" },
        work_tool: { url: "https://mcp.example.work/tools" },
      },
    };
    for (const path of [
      "dot_gemini/config/modify_private_mcp_config.json",
      "modify_private_dot_claude.json",
      "dot_pi/agent/modify_private_mcp.json",
    ]) {
      const out = JSON.parse(
        render(path, workData, { env: noFnoxEnv, input: JSON.stringify(staleBifrost) }),
      );
      assert.equal(out.mcpServers.home_assistant, undefined);
      assert.deepEqual(out.mcpServers.work_tool, staleBifrost.mcpServers.work_tool);
      assert.ok(out.mcpServers.atuin);
    }
    const opencode = JSON.parse(
      render("dot_config/opencode/modify_private_opencode.json", workData, {
        env: noFnoxEnv,
        input: JSON.stringify({
          mcp: {
            servers: { home_assistant: { url: "https://bifrost.excloo.com/mcp/home-assistant" } },
          },
        }),
      }),
    );
    assert.equal(opencode.mcp.servers.home_assistant, undefined);
    assert.equal(opencode.providers, undefined);
    assert.ok(opencode.mcp.servers.atuin);

    const claudeSettings = JSON.parse(
      render("dot_claude/modify_private_settings.json", workData, { env: noFnoxEnv, input: "{}" }),
    );
    assert.equal(claudeSettings.extraKnownMarketplaces, undefined);
    assert.equal(claudeSettings.enabledPlugins["agents@maxexcloo"], undefined);

    const geminiSkills = JSON.parse(
      render("dot_gemini/config/modify_skills.json", workData, { env: noFnoxEnv, input: "{}" }),
    );
    assert.equal(geminiSkills.entries.length, 1);
    assert.doesNotMatch(geminiSkills.entries[0].path, /personal$/);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("chezmoi.sh skips fetching homelab inventory on work Linux hosts", () => {
  const temp = mkdtempSync(join(tmpdir(), "dotfiles-work-linux-"));
  try {
    const config = join(temp, "chezmoi.toml");
    const fetchLog = join(temp, "fetches");
    writeFileSync(config, '[data]\nprofile = "work"\n');
    writeFileSync(fetchLog, "");
    const out = execFileSync(
      join(root, "chezmoi.sh"),
      ["--config", config, "execute-template", '{{ includeTemplate "profile" . }}'],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${root}tests/bin:${process.env.PATH}`,
          HOMELAB_TEST_FETCH_LOG: fetchLog,
          HOMELAB_TEST_UNAME: "Linux",
        },
      },
    );
    assert.equal(out, "work");
    assert.equal(readFileSync(fetchLog, "utf8"), "");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("minimal profile on mars keeps core CLI, host services and AppImages without dev or agent stack", () => {
  const override = {
    chezmoi: { os: "linux", hostname: "mars" },
    homelabInventory: { machines: { mars: {} }, services: {} },
  };
  const entries = managed(override);
  for (const expected of [
    ".config/atuin/config.toml",
    ".config/containers/systemd/romm-streaming.container",
    ".config/fish/config.fish",
    ".config/mise/conf.d/linux.toml",
    ".config/mise/config.toml",
    ".config/systemd/user/syncthingy.service",
  ]) {
    assert.ok(entries.includes(expected), `missing ${expected}`);
  }
  for (const forbidden of [
    ".agent-browser/config.json",
    ".agents/hooks/agent-guard",
    ".chezmoiscripts/agent-guard-tools.sh",
    ".claude/settings.json",
    ".config/fnox/config.toml",
    ".config/git/config",
    ".config/mise/conf.d/personal.toml",
    ".config/mise/conf.d/tools.toml",
    ".config/mise/tasks/checks.toml",
    ".ssh/config",
  ]) {
    assert.equal(entries.includes(forbidden), false, `unexpected ${forbidden}`);
  }

  const marsExternals = render(".chezmoiexternal.toml.tmpl", override);
  assert.match(marsExternals, /\["AppImages\/eden\.appimage"\]/);
  assert.match(marsExternals, /\["AppImages\/eglantine\.appimage"\]/);
  assert.doesNotMatch(marsExternals, /\.agents\/skills/);

  const macExternals = render(".chezmoiexternal.toml.tmpl", {
    chezmoi: { os: "darwin", hostname: "macbook-pro" },
  });
  assert.match(macExternals, /\.agents\/skills/);
  assert.doesNotMatch(macExternals, /AppImages\//);
});
