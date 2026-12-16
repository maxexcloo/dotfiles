import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const base = ["--source", root, "--config", "/dev/null", "--config-format", "toml"];
const execute = (args, input = "") =>
  execFileSync("chezmoi", [...base, ...args], { input, encoding: "utf8" });
const mercuryInventory = {
  machines: { mercury: { platform: "ucore", type: "workstation" } },
  services: {},
};
const render = (path, platform = "darwin", services) =>
  execute([
    "--override-data",
    JSON.stringify({
      chezmoi: { os: platform, ...(platform === "linux" ? { hostname: "mercury" } : {}) },
      ...(platform === "linux" ? { homelabInventory: mercuryInventory } : {}),
      ...(services ? { services } : {}),
    }),
    "execute-template",
    "--file",
    `home/${path}`,
  ]);
const yaml = (input) =>
  JSON.parse(
    execute(
      ["execute-template", "--with-stdin", "{{ .chezmoi.stdin | fromYaml | toJson }}"],
      input,
    ),
  );
const serviceRoot = "dot_config/services/onepassword-connect";

test("Service configuration can bootstrap into a fresh home before credential templates", () => {
  const temp = mkdtempSync(join(tmpdir(), "dotfiles-services-"));
  try {
    for (const platform of ["linux", "darwin"]) {
      const destination = join(temp, platform);
      mkdirSync(join(destination, ".config"), { recursive: true });
      const dataFile = join(temp, `${platform}.json`);
      writeFileSync(
        dataFile,
        JSON.stringify({
          chezmoi: { os: platform, ...(platform === "linux" ? { hostname: "mercury" } : {}) },
        }),
      );
      const config = join(temp, `${platform}.toml`);
      const env = {
        ...process.env,
        PATH: `${root}tests/bin:${process.env.PATH}`,
        HOMELAB_TEST_INVENTORY: JSON.stringify(mercuryInventory),
      };
      const chezmoi = (args) =>
        execFileSync(
          "chezmoi",
          ["--source", root, "--config", config, "--override-data-file", dataFile, ...args],
          { encoding: "utf8", env, stdio: "pipe" },
        );
      // `chezmoi init` renders the config template with the real OS, ignoring override data.
      writeFileSync(
        config,
        chezmoi(["execute-template", "--init", "--file", `${root}home/.chezmoi.toml.tmpl`]),
      );
      chezmoi([
        "--destination",
        destination,
        "--persistent-state",
        join(destination, "state.boltdb"),
        "--cache",
        join(temp, "cache"),
        "apply",
        join(destination, ".config/services"),
      ]);
      const connect = join(destination, ".config/services/onepassword-connect");
      assert.equal(existsSync(join(connect, "compose.yaml")), platform === "darwin");
      for (const service of ["api", "sync"]) {
        assert.equal(
          existsSync(join(connect, `onepassword-connect-${service}.container`)),
          platform === "linux",
        );
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("Connect keeps its macOS project, named volume and read-only credential mount", () => {
  const config = yaml(render(`${serviceRoot}/compose.yaml.tmpl`));
  assert.equal(config.name, "onepassword-connect");
  assert.deepEqual(config.volumes, { data: {} });
  for (const name of ["connect-api", "connect-sync"]) {
    const service = config.services[name];
    assert.equal(service.restart, "unless-stopped");
    assert.equal(service.volumes[0], "data:/home/opuser/.op/data");
    assert.deepEqual(service.volumes[1], {
      type: "bind",
      read_only: true,
      source: "${XDG_CONFIG_HOME:-${HOME}/.config}/op/connect/1password-credentials.json",
      target: "/home/opuser/.op/1password-credentials.json",
      bind: { create_host_path: false },
    });
  }
});

test("Connect Quadlets reuse the rootful volume and secret and keep the API on loopback", () => {
  const services = { connect: { port: 18080 } };
  for (const [component, setting] of [
    ["api", "PublishPort=127.0.0.1:18080:8080"],
    ["sync", "Environment=OP_HTTP_PORT=8081"],
  ]) {
    const unit = render(
      `${serviceRoot}/onepassword-connect-${component}.container.tmpl`,
      "linux",
      services,
    );
    assert.ok(unit.split("\n").includes(setting));
    assert.match(unit, /\nVolume=onepassword-connect:\/home\/opuser\/\.op\/data\n/);
    assert.match(
      unit,
      /\nSecret=onepassword-connect-credentials,target=\/home\/opuser\/\.op\/1password-credentials\.json,uid=999,mode=0400\n/,
    );
    assert.match(unit, /\nExecStartPre=\/usr\/bin\/podman volume exists onepassword-connect\n/);
  }
  assert.match(
    render("dot_config/fish/config.fish.tmpl", "linux", services),
    /set -gx OP_CONNECT_HOST http:\/\/127\.0\.0\.1:18080\n/,
  );
});
