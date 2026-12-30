import assert from "node:assert/strict";
import { test } from "node:test";
import { chezmoi, modify } from "./helpers.mjs";

const homeDir = chezmoi(["execute-template", "{{ .chezmoi.homeDir }}"]);
const render = (input) => modify("dot_gemini/antigravity-cli/modify_settings.json", input);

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
    const output = render(JSON.stringify(config));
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
    assert.equal(render(output), output);
  }
});
