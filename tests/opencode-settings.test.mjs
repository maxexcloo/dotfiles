import assert from "node:assert/strict";
import { test } from "node:test";
import { modify } from "./helpers.mjs";

const render = (input) => modify("dot_config/opencode/modify_cli.json", input);

test("OpenCode turns session tabs off and preserves unrelated CLI preferences", () => {
  for (const existing of [false, true]) {
    const config = existing
      ? {
          plugins: ["file:///fixture/tui.js"],
          tabs: { mode: "on", scope: "cwd" },
          theme: { mode: "dark", name: "fixture" },
        }
      : {};
    const output = render(JSON.stringify(config));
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
    assert.equal(render(output), output);
  }
});
