import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const base = ["--source", root, "--config", "/dev/null", "--config-format", "toml"];
const env = { ...process.env, PATH: `${root}tests/bin:${process.env.PATH}` };
const execute = (args, input = "") =>
  execFileSync("chezmoi", [...base, ...args], { env, input, encoding: "utf8" });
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

  test(`${client} provisions the gateway and preserves unrelated entries`, () => {
    for (const existing of [false, true]) {
      const foreign = {
        url: "https://foreign.example/bifrost.excloo.com/mcp",
        headers: { Authorization: "fixture" },
      };
      const config = existing
        ? {
            unrelated: true,
            ...(client === "OpenCode"
              ? {
                  permissions: [
                    { action: "external_directory", effect: "allow", resource: "/tmp" },
                    { action: "read", effect: "allow", resource: "*" },
                  ],
                  providers: { foreign: {}, "vercel-ai-gateway": { settings: {} } },
                }
              : {}),
            ...nest(section, {
              foreign,
            }),
          }
        : {};
      const output = render(JSON.stringify(config));
      const result = JSON.parse(output);
      const servers = dig(section, result);
      assert.equal(servers.bifrost.url, `${origin}/mcp`);
      assert.match(servers.bifrost.headers.Authorization, /^Bearer \S/);
      assert.equal([servers.atuin.command].flat()[0], "atuin");
      if (client === "OpenCode") {
        assert.equal(servers.bifrost.codemode, false);
        assert.deepEqual(result.websearch, { provider: "random" });
        assert.equal(result.providers.bifrost.settings.baseURL, `${origin}/v1`);
        assert.match(result.providers.deepseek.settings.apiKey, /^\S+$/);
        assert.match(result.providers.opencode.settings.apiKey, /^\S+$/);
        assert.match(result.providers["opencode-go"].settings.apiKey, /^\S+$/);
        assert.match(result.providers.vercel.settings.apiKey, /^\S+$/);
        assert.deepEqual(
          result.permissions.filter((entry) => entry.action === "external_directory"),
          [{ action: "external_directory", effect: "deny", resource: "*" }],
        );
      }
      if (client === "Claude") {
        assert.equal(result.projects[`${homeDir}/Scratch`].hasTrustDialogAccepted, true);
      }
      if (existing) {
        assert.equal(result.unrelated, true);
        assert.deepEqual(servers.foreign, foreign);
        if (client === "OpenCode") {
          assert.deepEqual(result.providers.foreign, {});
          assert.equal(result.providers["vercel-ai-gateway"], undefined);
        }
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

const antigravityTemplate = "home/dot_gemini/antigravity-cli/modify_settings.json";
const renderAntigravity = (input) =>
  execute(["execute-template", "--with-stdin", "--file", antigravityTemplate], input);

test("Antigravity CLI sets always-proceed preferences, drops allowlists and trusts Scratch without home", () => {
  for (const existing of [false, true]) {
    const config = existing
      ? {
          agentMode: "default",
          allowNonWorkspaceAccess: true,
          colorScheme: "dark",
          model: "fixture",
          notifications: true,
          permissions: {
            allow: ["mcp(*)", "command(git)"],
            deny: ["command(rm)"],
          },
          trustedWorkspaces: [homeDir, "/tmp/custom"],
          verbosity: "low",
        }
      : {};
    const output = renderAntigravity(JSON.stringify(config));
    const result = JSON.parse(output);
    assert.equal(result.agentMode, undefined);
    assert.equal(result.allowNonWorkspaceAccess, undefined);
    assert.equal(result.colorScheme, undefined);
    assert.equal(result.notifications, undefined);
    assert.equal(result.permissions, undefined);
    assert.equal(result.verbosity, undefined);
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

const claudeSettingsTemplate = "home/dot_claude/modify_settings.json";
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
  assert.equal(darwinResult.outputStyle, "Concise");
  assert.equal(darwinResult.attribution, false);
  assert.equal(darwinResult.enabledPlugins["agents@maxexcloo"], undefined);
  assert.equal(darwinResult.enabledPlugins["swift-lsp@claude-plugins-official"], true);
  assert.equal(darwinResult.model, "opus");
  assert.equal(renderClaudeSettings(darwinOutput, "darwin"), darwinOutput);

  // Unsorted input with matching values (including integer 0) must stay untouched.
  const unsorted = JSON.stringify({
    tui: darwinResult.tui,
    theme: darwinResult.theme,
    spinnerTipsEnabled: darwinResult.spinnerTipsEnabled,
    preferredNotifChannel: darwinResult.preferredNotifChannel,
    pluginConfigs: darwinResult.pluginConfigs,
    permissions: darwinResult.permissions,
    outputStyle: darwinResult.outputStyle,
    model: darwinResult.model,
    hooks: darwinResult.hooks,
    feedbackSurveyRate: 0,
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
  assert.equal(linuxResult.enabledPlugins["agents@maxexcloo"], undefined);
});

test("Pi configures the gateway, native providers and Atuin", () => {
  const render = (name) =>
    JSON.parse(execute([...override, "execute-template", "--file", `home/dot_pi/agent/${name}`]));
  const { atuin, bifrost } = render("private_mcp.json.tmpl").mcpServers;
  assert.equal(atuin.command, "atuin");
  assert.equal(bifrost.url, `${origin}/mcp`);
  assert.match(bifrost.headers.Authorization, /^Bearer \S/);
  const { providers } = render("private_models.json.tmpl");
  assert.equal(providers.bifrost.baseUrl, `${origin}/v1`);
  for (const name of ["bifrost", "deepseek", "opencode", "opencode-go", "vercel-ai-gateway"]) {
    assert.match(providers[name].apiKey, /^\S+$/);
  }
});

test("Pi lists the gateway's models with the key from its rendered models.json", async (t) => {
  const agent = mkdtempSync(join(tmpdir(), "dotfiles-pi-"));
  t.after(() => rmSync(agent, { recursive: true, force: true }));
  const template = "home/dot_pi/agent/private_models.json.tmpl";
  writeFileSync(
    join(agent, "models.json"),
    execute([...override, "execute-template", "--file", template]),
  );
  mkdirSync(join(agent, "extensions"));
  const extension = join(agent, "extensions/bifrost-models.ts");
  copyFileSync(join(root, "home/dot_pi/agent/extensions/bifrost-models.ts"), extension);
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: [{ id: "cloud/auto" }, { id: "fallback" }] }),
  );
  const registerProvider = t.mock.fn();
  const { default: register } = await import(pathToFileURL(extension).href);
  await register({ registerProvider });
  const [url, { headers }] = fetch.mock.calls[0].arguments;
  assert.equal(url, `${origin}/v1/models`);
  assert.equal(headers.Authorization, "Bearer test-get");
  const [name, provider] = registerProvider.mock.calls[0].arguments;
  assert.equal(name, "bifrost");
  assert.equal(provider.apiKey, "test-get");
  assert.deepEqual(
    provider.models.map(({ id }) => id),
    ["cloud/auto"],
  );
});
