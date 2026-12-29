import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
    ".config/services",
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

  const linuxWorkstationEntries = managed({
    chezmoi: { os: "linux", hostname: "mercury" },
    homelabInventory: {
      machines: { mercury: { platform: "ucore", type: "workstation" } },
      services: {},
    },
  });
  for (const forbidden of [".config/ios-review", ".config/services", ".local/bin/homeclaw-cli"]) {
    assert.equal(linuxWorkstationEntries.includes(forbidden), false, `unexpected ${forbidden}`);
  }
  assert.equal(linuxWorkstationEntries.includes(".chezmoiscripts/vscode-extensions.sh"), false);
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
    ".config/services",
    ".config/systemd/user/syncthingy.service",
  ]) {
    assert.equal(entries.includes(forbidden), false, `unexpected ${forbidden}`);
  }
  assert.equal(render(".chezmoiexternal.toml.tmpl", override).trim(), "");
});

test("Linux init reads a sibling Homelab checkout's inventory before GitHub's", () => {
  const temp = mkdtempSync(join(tmpdir(), "dotfiles-inventory-"));
  try {
    const inventory = (name) => JSON.stringify({ machines: { [name]: {} }, services: {} });
    const workingTree = join(temp, "dotfiles");
    const template = join(root, "home/.chezmoi.toml.tmpl");
    const override = JSON.stringify({ chezmoi: { os: "linux", workingTree } });
    const env = {
      ...process.env,
      HOMELAB_TEST_INVENTORY: inventory("remote"),
      PATH: `${root}tests/bin:${process.env.PATH}`,
    };
    const machines = () => {
      const config = execFileSync(
        "chezmoi",
        [...base, "--override-data", override, "execute-template", "--init", "--file", template],
        { encoding: "utf8", env },
      );
      const parse = "{{ (.chezmoi.stdin | fromToml).data.homelabInventory.machines | toJson }}";
      return Object.keys(
        JSON.parse(
          execFileSync("chezmoi", [...base, "execute-template", "--with-stdin", parse], {
            encoding: "utf8",
            input: config,
          }),
        ),
      );
    };
    mkdirSync(workingTree);
    assert.deepEqual(machines(), ["remote"]);
    mkdirSync(join(temp, "homelab"));
    writeFileSync(join(temp, "homelab/inventory.json"), inventory("local"));
    assert.deepEqual(machines(), ["local"]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
