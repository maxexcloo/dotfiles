import assert from "node:assert/strict";
import { test } from "node:test";
import { modify } from "./helpers.mjs";

const render = (input, os) => modify("dot_claude/modify_settings.json", input, { chezmoi: { os } });

test("Claude settings manage OS plugins, preserve unmanaged keys and stay byte-identical when already synced", () => {
  const darwinOutput = render(JSON.stringify({ model: "opus" }), "darwin");
  const darwinResult = JSON.parse(darwinOutput);
  assert.equal(darwinResult.feedbackSurveyRate, 0);
  assert.equal(darwinResult.outputStyle, "Concise");
  assert.equal(darwinResult.attribution, false);
  assert.equal(darwinResult.enabledPlugins["agents@maxexcloo"], undefined);
  assert.equal(darwinResult.enabledPlugins["swift-lsp@claude-plugins-official"], true);
  assert.equal(darwinResult.model, "opus");
  assert.equal(render(darwinOutput, "darwin"), darwinOutput);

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
  assert.equal(render(unsorted, "darwin"), unsorted);

  const linuxResult = JSON.parse(render("{}", "linux"));
  assert.equal(linuxResult.enabledPlugins["swift-lsp@claude-plugins-official"], undefined);
  assert.equal(linuxResult.enabledPlugins["agents@maxexcloo"], undefined);
});
