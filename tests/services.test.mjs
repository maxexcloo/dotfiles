import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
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

test("macOS service configuration can bootstrap into a fresh home before credential templates", () => {
  const temp = mkdtempSync(join(tmpdir(), "dotfiles-services-"));
  try {
    mkdirSync(join(temp, ".config"));
    execute([
      "--override-data",
      JSON.stringify({ chezmoi: { os: "darwin" } }),
      "--destination",
      temp,
      "--persistent-state",
      join(temp, "state.boltdb"),
      "--cache",
      join(temp, "cache"),
      "apply",
      join(temp, ".config/services"),
    ]);
    assert.ok(existsSync(join(temp, ".config/services/onepassword-connect/compose.yaml")));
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

test("Linux workstations reach the host's Connect server on loopback", () => {
  assert.match(
    render("dot_config/fish/config.fish.tmpl", "linux", { connect: { port: 18080 } }),
    /set -gx OP_CONNECT_HOST http:\/\/127\.0\.0\.1:18080\n/,
  );
});
