import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { render, root } from "./helpers.mjs";

const origin = "https://managed.example";
const override = { bifrost: { origin } };

test("Pi configures the gateway, native providers and Atuin", () => {
  const parse = (name) => JSON.parse(render(`dot_pi/agent/${name}`, override));
  const { atuin, bifrost } = parse("private_mcp.json.tmpl").mcpServers;
  assert.equal(atuin.command, "atuin");
  assert.equal(bifrost.url, `${origin}/mcp`);
  assert.match(bifrost.headers.Authorization, /^Bearer \S/);
  const { providers } = parse("private_models.json.tmpl");
  assert.equal(providers.bifrost.baseUrl, `${origin}/v1`);
  for (const name of ["bifrost", "deepseek", "opencode", "opencode-go", "vercel-ai-gateway"]) {
    assert.match(providers[name].apiKey, /^\S+$/);
  }
});

test("Pi lists the gateway's models with the key from its rendered models.json", async (t) => {
  const agent = mkdtempSync(join(tmpdir(), "dotfiles-pi-"));
  t.after(() => rmSync(agent, { recursive: true, force: true }));
  writeFileSync(
    join(agent, "models.json"),
    render("dot_pi/agent/private_models.json.tmpl", override),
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
