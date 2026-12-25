import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const base = ["--source", root, "--config", "/dev/null", "--config-format", "toml"];
const execute = (args) => execFileSync("chezmoi", [...base, ...args], { encoding: "utf8" });
const managed = (override) =>
  execute(["--override-data", JSON.stringify(override), "managed", "--include=all"])
    .trim()
    .split("\n")
    .filter(Boolean);
const render = (path, override) =>
  execute([
    "--override-data",
    JSON.stringify(override),
    "execute-template",
    "--file",
    join(root, "home", path),
  ]);

test("bazzite hosts get core CLI, gaming services and AppImages without dev or agent stack", () => {
  const override = {
    chezmoi: { os: "linux", hostname: "mars" },
    homelabInventory: {
      machines: { mars: { platform: "bazzite", type: "workstation" } },
      services: {},
    },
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
    ".claude/settings.json",
    ".config/fnox/config.toml",
    ".config/git/config",
    ".config/mise/conf.d/workstation.toml",
    ".config/mise/conf.d/tools.toml",
    ".config/mise/tasks/checks.toml",
    ".config/services/onepassword-connect/onepassword-connect-api.container",
    ".local/bin/orca-ask",
    ".ssh/config",
  ]) {
    assert.equal(entries.includes(forbidden), false, `unexpected ${forbidden}`);
  }

  const fish = render("dot_config/fish/config.fish.tmpl", override);
  assert.doesNotMatch(fish, /http:\/\/127\.0\.0\.1:|ORCA_USER_DATA_PATH/);

  const marsExternals = render(".chezmoiexternal.toml.tmpl", override);
  assert.match(marsExternals, /\["AppImages\/eden\.appimage"\]/);
  assert.match(marsExternals, /\["AppImages\/eglantine\.appimage"\]/);
  assert.doesNotMatch(marsExternals, /\.agents\/skills/);

  const macExternals = render(".chezmoiexternal.toml.tmpl", {
    chezmoi: { os: "darwin", hostname: "macbook-pro" },
  });
  assert.match(macExternals, /\.agents\/skills/);
  assert.doesNotMatch(macExternals, /AppImages\//);

  const macEntries = managed({ chezmoi: { os: "darwin", hostname: "macbook-pro" } });
  assert.ok(macEntries.includes(".local/bin/homeclaw-cli"));
  assert.ok(macEntries.includes(".chezmoiscripts/vscode-extensions.sh"));
  assert.ok(macEntries.includes(".config/mise/conf.d/agents.toml"));
  assert.equal(macEntries.includes(".config/mise/conf.d/sandbox.toml"), false);

  const linuxWorkstationEntries = managed({
    chezmoi: { os: "linux", hostname: "mercury" },
    homelabInventory: {
      machines: { mercury: { platform: "ucore", type: "workstation" } },
      services: {},
    },
  });
  assert.equal(linuxWorkstationEntries.includes(".local/bin/homeclaw-cli"), false);
  assert.equal(linuxWorkstationEntries.includes(".chezmoiscripts/vscode-extensions.sh"), false);
  assert.ok(linuxWorkstationEntries.includes(".config/mise/conf.d/agents.toml"));
  assert.equal(linuxWorkstationEntries.includes(".config/mise/conf.d/sandbox.toml"), false);
});

test("non-workstation ucore hosts get only the minimal base without Connect, agents or gaming units", () => {
  const override = {
    chezmoi: { os: "linux", hostname: "pluto" },
    homelabInventory: { machines: { pluto: { platform: "ucore", type: "backup" } }, services: {} },
  };
  const entries = managed(override);
  assert.ok(entries.includes(".config/mise/config.toml"));
  assert.ok(entries.includes(".config/mise/conf.d/linux.toml"));
  assert.ok(entries.includes(".config/fish/config.fish"));
  for (const forbidden of [
    ".config/containers/systemd/romm-streaming.container",
    ".config/fnox/config.toml",
    ".config/mise/conf.d/workstation.toml",
    ".config/services/onepassword-connect/onepassword-connect-api.container",
    ".config/systemd/user/syncthingy.service",
  ]) {
    assert.equal(entries.includes(forbidden), false, `unexpected ${forbidden}`);
  }
  assert.equal(render(".chezmoiexternal.toml.tmpl", override).trim(), "");
});

test("the sandbox gets the agent configuration without host credentials", () => {
  const env = { ...process.env, IS_SANDBOX: "1", BIFROST_API_KEY: "placeholder" };
  const run = (args, customEnv = env) =>
    execFileSync("chezmoi", [...base, ...args], {
      encoding: "utf8",
      env: customEnv,
      input: "{}",
      stdio: ["pipe", "pipe", "pipe"],
    });
  const entries = run(["managed", "--include=all"]).trim().split("\n");
  for (const expected of [
    ".agents/AGENTS.md",
    ".agents/hooks/agent-guard",
    ".claude/settings.json",
    ".config/billion-context/billion-context.json",
    ".config/mise/conf.d/agents.toml",
    ".config/mise/conf.d/sandbox.toml",
  ]) {
    assert.ok(entries.includes(expected), `missing ${expected}`);
  }
  for (const forbidden of [
    ".claude/skills/agent-browser",
    ".claude/skills/orca-cli",
    ".claude/skills/orchestration",
    ".config/atuin",
    ".config/fnox",
    ".config/mise/conf.d/workstation.toml",
    ".local",
    ".pi/agent/models.json",
    ".ssh",
  ]) {
    assert.equal(entries.includes(forbidden), false, `unexpected ${forbidden}`);
  }
  const settings = run([
    "execute-template",
    "--with-stdin",
    "--file",
    join(root, "home/dot_claude/modify_private_settings.json"),
  ]);
  assert.equal(JSON.parse(settings).permissions.defaultMode, "bypassPermissions");

  const gitConfig = run([
    "execute-template",
    "--file",
    join(root, "home/dot_config/git/config.tmpl"),
  ]);
  assert.doesNotMatch(gitConfig, /gpgsign|fnox|git-credential/);

  const claude = JSON.parse(
    run([
      "execute-template",
      "--with-stdin",
      "--file",
      join(root, "home/modify_private_dot_claude.json"),
    ]),
  );
  assert.ok(claude.mcpServers.bifrost);
  assert.equal(claude.mcpServers.atuin, undefined);

  const piMcp = JSON.parse(
    run(["execute-template", "--file", join(root, "home/dot_pi/agent/private_mcp.json.tmpl")]),
  );
  assert.ok(piMcp.mcpServers.bifrost);
  assert.equal(piMcp.mcpServers.atuin, undefined);

  const opencode = JSON.parse(
    run([
      "execute-template",
      "--with-stdin",
      "--file",
      join(root, "home/dot_config/opencode/modify_private_opencode.json"),
    ]),
  );
  assert.ok(opencode.mcp.servers.bifrost);
  assert.equal(opencode.mcp.servers.atuin, undefined);

  const geminiMcp = JSON.parse(
    run([
      "execute-template",
      "--with-stdin",
      "--file",
      join(root, "home/dot_gemini/config/modify_private_mcp_config.json"),
    ]),
  );
  assert.ok(geminiMcp.mcpServers.bifrost);
  assert.equal(geminiMcp.mcpServers.atuin, undefined);

  const missingKeyEnv = { ...process.env, IS_SANDBOX: "1" };
  delete missingKeyEnv.BIFROST_API_KEY;
  assert.throws(() =>
    run(
      ["execute-template", "--file", join(root, "home/dot_pi/agent/private_mcp.json.tmpl")],
      missingKeyEnv,
    ),
  );
});
