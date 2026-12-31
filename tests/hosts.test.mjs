import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chezmoi, render, root } from "./helpers.mjs";

const managed = (override, inventory) =>
  chezmoi(["managed", "--include=all"], { inventory, override }).trim().split("\n").filter(Boolean);

test("bazzite hosts get core CLI, gaming services and AppImages without dev or agent stack", () => {
  const override = { chezmoi: { os: "linux", hostname: "mars" } };
  const inventory = {
    machines: { mars: { platform: "bazzite", type: "workstation" } },
    services: {},
  };
  const entries = managed(override, inventory);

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
    ".config/services",
    ".local/bin/orca-ask",
    ".ssh/config",
  ]) {
    assert.equal(entries.includes(forbidden), false, `unexpected ${forbidden}`);
  }

  const fish = render("dot_config/fish/config.fish.tmpl", override, inventory);
  assert.doesNotMatch(fish, /http:\/\/127\.0\.0\.1:|ORCA_USER_DATA_PATH/);

  const marsExternals = render(".chezmoiexternal.toml.tmpl", override, inventory);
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

  const linuxWorkstationEntries = managed(
    { chezmoi: { os: "linux", hostname: "mercury" } },
    { machines: { mercury: { platform: "ucore", type: "workstation" } }, services: {} },
  );
  for (const forbidden of [
    ".config/device-review",
    ".config/services",
    ".local/bin/homeclaw-cli",
  ]) {
    assert.equal(linuxWorkstationEntries.includes(forbidden), false, `unexpected ${forbidden}`);
  }
  assert.equal(linuxWorkstationEntries.includes(".chezmoiscripts/vscode-extensions.sh"), false);
  // The per-kind file must share the general one's name to replace it.
  for (const unit of [
    "scope",
    "orca-daemon-.scope",
    "orca-terminal-host-.scope",
    "orca-serve-.service",
  ]) {
    const limits = `.config/systemd/user/${unit}.d/limits.conf`;
    assert.ok(linuxWorkstationEntries.includes(limits), `missing ${limits}`);
    assert.equal(entries.includes(limits), false, `unexpected ${limits}`);
  }
});

test("non-workstation ucore hosts get only the minimal base without Connect, agents or gaming units", () => {
  const override = { chezmoi: { os: "linux", hostname: "pluto" } };
  const inventory = { machines: { pluto: { platform: "ucore", type: "backup" } }, services: {} };
  const entries = managed(override, inventory);
  assert.ok(entries.includes(".config/mise/config.toml"));
  assert.ok(entries.includes(".config/mise/conf.d/linux.toml"));
  assert.ok(entries.includes(".config/fish/config.fish"));
  for (const forbidden of [
    ".config/containers/systemd/romm-streaming.container",
    ".config/fnox/config.toml",
    ".config/mise/conf.d/workstation.toml",
    ".config/services",
    ".config/systemd/user/syncthingy.service",
  ]) {
    assert.equal(entries.includes(forbidden), false, `unexpected ${forbidden}`);
  }
  assert.equal(render(".chezmoiexternal.toml.tmpl", override, inventory).trim(), "");
});

test("Linux reads the current inventory on every run, from a sibling checkout before GitHub", (t) => {
  const temp = mkdtempSync(join(tmpdir(), "dotfiles-inventory-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const workingTree = join(temp, "dotfiles");
  const inventory = (platform) => ({ machines: { mars: { platform } }, services: {} });
  const override = {
    chezmoi: { os: "linux", hostname: "mars", workingTree },
    // Configs written by an older init still hold a copy.
    homelabInventory: inventory("stale"),
  };
  const role = (remote) =>
    chezmoi(["execute-template", '{{ includeTemplate "host-role" . }}'], {
      inventory: inventory(remote),
      override,
    });
  mkdirSync(workingTree);
  assert.equal(role("bazzite"), "bazzite");
  assert.equal(role("other"), "minimal");
  mkdirSync(join(temp, "homelab"));
  const checkout = (platform) =>
    writeFileSync(join(temp, "homelab/inventory.json"), JSON.stringify(inventory(platform)));
  checkout("bazzite");
  assert.equal(role("other"), "bazzite");
  checkout("other");
  assert.equal(role("bazzite"), "minimal");
});

test("templates that need the inventory fail when it can't be read", () => {
  assert.throws(
    () =>
      chezmoi(["execute-template", '{{ includeTemplate "host-role" . }}'], {
        env: { HOMELAB_TEST_INVENTORY: "Not Found" },
        override: { chezmoi: { os: "linux", hostname: "mars" } },
      }),
    /host-role/,
  );
});
