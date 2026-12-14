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
const override = ["--override-data", JSON.stringify({ bifrost: { origin } })];
const nest = (path, value) =>
  path.split(".").reduceRight((inner, key) => ({ [key]: inner }), value);
const dig = (path, value) => path.split(".").reduce((inner, key) => inner[key], value);
const convert = (input, expression) =>
  execute(["execute-template", "--with-stdin", expression], input);

for (const [client, path, section, credential] of [
  ["Antigravity", "home/dot_gemini/config/modify_private_mcp_config.json", "mcpServers", "headers"],
  ["Claude", "home/modify_private_dot_claude.json", "mcpServers", "headers"],
  ["Codex", "home/private_dot_codex/modify_private_config.toml", "mcp_servers", "http_headers"],
  ["OpenCode", "home/dot_config/opencode/modify_private_opencode.json", "mcp.servers", "headers"],
  ["Pi", "home/dot_pi/agent/modify_private_mcp.json", "mcpServers", "headers"],
]) {
  const encode = (value) =>
    client === "Codex"
      ? convert(JSON.stringify(value), "{{ .chezmoi.stdin | fromJson | toToml }}")
      : JSON.stringify(value);
  const decode = (value) =>
    JSON.parse(
      client === "Codex" ? convert(value, "{{ .chezmoi.stdin | fromToml | toJson }}") : value,
    );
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
      const output = render(encode(config));
      const result = decode(output);
      const servers = dig(section, result);
      for (const [name, path] of Object.entries(inventory)) {
        assert.equal(servers[name].url, origin + path);
        assert.match(servers[name][credential].Authorization, /^Bearer \S/);
        if (client === "OpenCode") assert.equal(servers[name].codemode, false);
      }
      assert.equal([servers.atuin.command].flat()[0], "atuin");
      if (existing) {
        if (client === "Antigravity") assert.equal(servers.home_assistant.serverUrl, undefined);
        assert.equal(result.unrelated, true);
        assert.equal(servers.home_assistant.timeout, client === "Pi" ? 15 : 12);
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
          theme: { mode: "system", name: "fixture" },
        }
      : {};
    const output = renderCli(JSON.stringify(config));
    const result = JSON.parse(output);
    assert.equal(result.$schema, "https://opencode.ai/v2/cli.json");
    assert.equal(result.tabs.mode, "off");
    assert.equal(result.session.sidebar, "hide");
    assert.equal(result.session.thinking, "hide");
    assert.equal(result.session.image_preview, undefined);
    if (existing) {
      assert.equal(result.tabs.scope, "cwd");
      assert.deepEqual(result.plugins, config.plugins);
      assert.deepEqual(result.theme, config.theme);
    }
    assert.equal(renderCli(output), output);
  }
});

const antigravityTemplate = "home/dot_gemini/antigravity-cli/modify_private_settings.json";
const renderAntigravity = (input) =>
  execute(["execute-template", "--with-stdin", "--file", antigravityTemplate], input);
const homeDir = execute(["execute-template", "{{ .chezmoi.homeDir }}"]);
const osName = execute(["execute-template", "{{ .chezmoi.os }}"]);

test("Antigravity CLI merges auto permissions and trusted workspaces without dropping existing entries", () => {
  for (const existing of [false, true]) {
    const config = existing
      ? {
          agentMode: "default",
          allowNonWorkspaceAccess: true,
          model: "fixture",
          permissions: {
            allow: ["mcp(*)", "command(git)"],
            deny: ["command(rm)"],
          },
          trustedWorkspaces: ["/tmp/custom"],
        }
      : {};
    const output = renderAntigravity(JSON.stringify(config));
    const result = JSON.parse(output);
    assert.equal(result.agentMode, undefined);
    assert.equal(result.allowNonWorkspaceAccess, undefined);
    for (const rule of [
      "mcp(*)",
      "read_url(*)",
      `write_file(${homeDir}/.cache)`,
      `write_file(${homeDir}/.local/state)`,
    ]) {
      assert.equal(result.permissions.allow.filter((entry) => entry === rule).length, 1);
    }
    const macCache = `write_file(${homeDir}/Library/Caches)`;
    assert.equal(result.permissions.allow.includes(macCache), osName === "darwin");
    assert.ok(result.trustedWorkspaces.includes(homeDir));
    assert.ok(result.trustedWorkspaces.includes(`${homeDir}/Scratch`));
    if (existing) {
      assert.equal(result.model, "fixture");
      assert.ok(result.permissions.allow.includes("command(git)"));
      assert.deepEqual(result.permissions.deny, ["command(rm)"]);
      assert.ok(result.trustedWorkspaces.includes("/tmp/custom"));
    }
    assert.equal(renderAntigravity(output), output);
  }
});
