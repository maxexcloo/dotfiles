import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const base = ["--source", root, "--config", "/dev/null", "--config-format", "toml"];
const env = { ...process.env, PATH: `${root}tests/bin:${process.env.PATH}` };
const execute = (args, input = "") =>
  execFileSync("chezmoi", [...base, ...args], { env, input, encoding: "utf8" });
const inventory = JSON.parse(execute(["execute-template", "{{ .mcp | toJson }}"]));
const origin = "https://managed.example";
const homeDir = execute(["execute-template", "{{ .chezmoi.homeDir }}"]);
const override = ["--override-data", JSON.stringify({ bifrost: { origin } })];
const nest = (path, value) =>
  path.split(".").reduceRight((inner, key) => ({ [key]: inner }), value);
const dig = (path, value) => path.split(".").reduce((inner, key) => inner[key], value);

for (const [client, path, section] of [
  ["Antigravity", "home/dot_gemini/config/modify_private_mcp_config.json", "mcpServers"],
  ["Claude", "home/modify_private_dot_claude.json", "mcpServers"],
  ["OpenCode", "home/dot_config/opencode/modify_private_opencode.json", "mcp.servers"],
]) {
  const render = (input) =>
    execute([...override, "execute-template", "--with-stdin", "--file", path], input);

  test(`${client} provisions fresh inventory, prunes stale Bifrost servers and preserves unrelated entries`, () => {
    for (const existing of [false, true]) {
      const foreign = {
        url: "https://foreign.example/bifrost.excloo.com/mcp",
        headers: { Authorization: "fixture" },
      };
      const stale = {
        url: `${origin}/mcp/retired`,
        headers: { Authorization: "other-fixture" },
      };
      const config = existing
        ? {
            unrelated: true,
            ...nest(section, {
              foreign,
              stale,
              home_assistant: {
                url: "https://obsolete.example/mcp",
                ...(client === "Antigravity" ? { serverUrl: "https://obsolete.example/sse" } : {}),
                timeout: 12,
                headers: { Authorization: "stale-fixture" },
              },
            }),
          }
        : {};
      const output = render(JSON.stringify(config));
      const result = JSON.parse(output);
      const servers = dig(section, result);
      for (const [name, path] of Object.entries(inventory)) {
        assert.equal(servers[name].url, origin + path);
        assert.match(servers[name].headers.Authorization, /^Bearer \S/);
        if (client === "OpenCode") assert.equal(servers[name].codemode, false);
      }
      assert.equal([servers.atuin.command].flat()[0], "atuin");
      if (client === "OpenCode") {
        assert.match(result.providers.deepseek.settings.apiKey, /^\S+$/);
      }
      if (client === "Claude") {
        assert.equal(result.projects[`${homeDir}/Scratch`].hasTrustDialogAccepted, true);
      }
      if (existing) {
        if (client === "Antigravity") assert.equal(servers.home_assistant.serverUrl, undefined);
        assert.equal(result.unrelated, true);
        assert.equal(servers.home_assistant.timeout, 12);
        assert.deepEqual(servers.foreign, foreign);
        assert.equal(servers.stale, undefined);
      }
      assert.equal(render(output), output);
    }
  });
}

const cliTemplate = "home/dot_config/opencode/modify_cli.json";
const renderCli = (input) =>
  execute(["execute-template", "--with-stdin", "--file", cliTemplate], input);

test("OpenCode turns session tabs off and preserves unrelated CLI preferences", () => {
  for (const existing of [false, true]) {
    const config = existing
      ? {
          plugins: ["file:///fixture/tui.js"],
          tabs: { mode: "on", scope: "cwd" },
          theme: { mode: "dark", name: "fixture" },
        }
      : {};
    const output = renderCli(JSON.stringify(config));
    const result = JSON.parse(output);
    assert.equal(result.$schema, "https://opencode.ai/v2/cli.json");
    assert.equal(result.highlights, false);
    assert.equal(result.attention.notifications, false);
    assert.equal(result.attention.sound, false);
    assert.equal(result.prompt.hints, false);
    assert.equal(result.tabs.mode, "off");
    assert.deepEqual(result.theme, { mode: "system", name: "system" });
    assert.equal(result.session.sidebar, "hide");
    assert.equal(result.session.thinking, "hide");
    assert.equal(result.session.image_preview, undefined);
    if (existing) {
      assert.equal(result.tabs.scope, "cwd");
      assert.deepEqual(result.plugins, config.plugins);
    }
    assert.equal(renderCli(output), output);
  }
});

const antigravityTemplate = "home/dot_gemini/antigravity-cli/modify_private_settings.json";
const renderAntigravity = (input) =>
  execute(["execute-template", "--with-stdin", "--file", antigravityTemplate], input);

test("Antigravity CLI sets always-proceed preferences, drops allowlists and trusts Scratch without home", () => {
  for (const existing of [false, true]) {
    const config = existing
      ? {
          agentMode: "default",
          allowNonWorkspaceAccess: true,
          model: "fixture",
          notifications: true,
          permissions: {
            allow: ["mcp(*)", "command(git)"],
            deny: ["command(rm)"],
          },
          trustedWorkspaces: [homeDir, "/tmp/custom"],
        }
      : {};
    const output = renderAntigravity(JSON.stringify(config));
    const result = JSON.parse(output);
    assert.equal(result.agentMode, undefined);
    assert.equal(result.allowNonWorkspaceAccess, undefined);
    assert.equal(result.notifications, undefined);
    assert.equal(result.permissions, undefined);
    assert.equal(result.altScreenMode, "always");
    assert.equal(result.toolPermission, "always-proceed");
    assert.equal(result.showTips, false);
    assert.equal(result.showFeedbackSurvey, false);
    assert.equal(result.trustedWorkspaces.includes(homeDir), false);
    assert.ok(result.trustedWorkspaces.includes(`${homeDir}/Scratch`));
    if (existing) {
      assert.equal(result.model, "fixture");
      assert.ok(result.trustedWorkspaces.includes("/tmp/custom"));
    }
    assert.equal(renderAntigravity(output), output);
  }
});

const claudeSettingsTemplate = "home/dot_claude/modify_private_settings.json";
const renderClaudeSettings = (input, os = "darwin") =>
  execute(
    [
      "--override-data",
      JSON.stringify({ chezmoi: { os } }),
      "execute-template",
      "--with-stdin",
      "--file",
      claudeSettingsTemplate,
    ],
    input,
  );

test("Claude settings manage OS plugins, preserve unmanaged keys and stay byte-identical when already synced", () => {
  const darwinOutput = renderClaudeSettings(JSON.stringify({ model: "opus" }), "darwin");
  const darwinResult = JSON.parse(darwinOutput);
  assert.equal(darwinResult.feedbackSurveyRate, 0);
  assert.equal(darwinResult.skipWorkflowUsageWarning, true);
  assert.equal(darwinResult.enabledPlugins["swift-lsp@claude-plugins-official"], true);
  assert.equal(darwinResult.model, "opus");
  assert.equal(renderClaudeSettings(darwinOutput, "darwin"), darwinOutput);

  // Unsorted input with matching values (including integer 0) must stay untouched.
  const unsorted = JSON.stringify({
    tui: darwinResult.tui,
    theme: darwinResult.theme,
    spinnerTipsEnabled: darwinResult.spinnerTipsEnabled,
    skipWorkflowUsageWarning: darwinResult.skipWorkflowUsageWarning,
    preferredNotifChannel: darwinResult.preferredNotifChannel,
    pluginConfigs: darwinResult.pluginConfigs,
    permissions: darwinResult.permissions,
    outputStyle: darwinResult.outputStyle,
    model: darwinResult.model,
    hooks: darwinResult.hooks,
    feedbackSurveyRate: 0,
    extraKnownMarketplaces: darwinResult.extraKnownMarketplaces,
    env: darwinResult.env,
    enabledPlugins: darwinResult.enabledPlugins,
    enableArtifact: darwinResult.enableArtifact,
    disableClaudeAiConnectors: darwinResult.disableClaudeAiConnectors,
    autoMemoryEnabled: darwinResult.autoMemoryEnabled,
    attribution: darwinResult.attribution,
  });
  assert.equal(renderClaudeSettings(unsorted, "darwin"), unsorted);

  const linuxResult = JSON.parse(renderClaudeSettings("{}", "linux"));
  assert.equal(linuxResult.enabledPlugins["swift-lsp@claude-plugins-official"], undefined);
  assert.equal(linuxResult.enabledPlugins["agents@maxexcloo"], true);
});

test("Crush configures Bifrost, native providers, all MCP servers, agent-guard hooks and quiet preferences", () => {
  const output = execute([
    ...override,
    "execute-template",
    "--file",
    "home/dot_config/crush/private_crushrc.tmpl",
  ]);
  for (const name of ["deepseek", "opencode-go", "opencode-zen"]) {
    assert.match(output, new RegExp(`^provider add ${name} --api-key "\\S+"$`, "m"));
  }
  assert.match(output, /^option notifications disabled$/m);
  assert.match(output, /^option default-mode yolo$/m);
  assert.match(output, /^option global-context-path "\$HOME\/\.agents\/AGENTS\.md"$/m);
  assert.match(output, new RegExp(`--base-url "${origin}/v1"`));
  assert.match(output, /^mcp add atuin --type stdio --command atuin --args mcp$/m);
  for (const [name, path] of Object.entries(inventory)) {
    assert.match(
      output,
      new RegExp(
        `^mcp add ${name} --type http --url "${origin}${path}" --header Authorization "Bearer \\$bifrost_key"$`,
        "m",
      ),
    );
  }
  assert.match(output, /^hook add PreToolUse --name agent-guard .*--on-error deny$/m);
  assert.match(output, /^hook add PostToolUse --name agent-guard .*post crush"$/m);
});
