import assert from "node:assert/strict";
import { test } from "node:test";
import { chezmoi, modify } from "./helpers.mjs";

const origin = "https://managed.example";
const override = { bifrost: { origin } };
const homeDir = chezmoi(["execute-template", "{{ .chezmoi.homeDir }}"]);
const nest = (path, value) =>
  path.split(".").reduceRight((inner, key) => ({ [key]: inner }), value);
const dig = (path, value) => path.split(".").reduce((inner, key) => inner[key], value);

for (const [client, path, section] of [
  ["Antigravity", "dot_gemini/config/modify_private_mcp_config.json", "mcpServers"],
  ["Claude", "modify_private_dot_claude.json", "mcpServers"],
  ["OpenCode", "dot_config/opencode/modify_private_opencode.json", "mcp.servers"],
]) {
  const render = (input) => modify(path, input, override);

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
