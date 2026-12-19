import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

test("native user applications follow Homelab endpoints and host membership", () => {
  const temp = mkdtempSync(join(tmpdir(), "dotfiles-user-apps-"));
  try {
    const inventory = {
      machines: {
        mercury: { platform: "ucore", type: "workstation" },
        mars: { platform: "bazzite", type: "workstation" },
      },
      services: {
        "mars/punktfunk": {
          machine: "mars",
          hostnames: ["punktfunk.mars.example.test"],
          port: 443,
          scheme: "https",
          url: "https://punktfunk.mars.example.test",
        },
        "mars/syncthing": {
          machine: "mars",
          hostnames: ["mars.example.test"],
          port: 8384,
          scheme: "http",
          url: "http://mars.example.test:8384",
        },
        "mercury/agent-browser": {
          machine: "mercury",
          hostname: "browser.example.test",
          hostnames: ["browser.example.test"],
          port: 443,
          scheme: "https",
          url: "https://browser.example.test",
        },
        "mercury/syncthing": {
          machine: "mercury",
          hostname: "sync.example.test",
          hostnames: ["sync.example.test"],
          port: 443,
          scheme: "https",
          url: "https://sync.example.test",
        },
      },
    };
    for (const [platform, hostname] of [
      ["linux", "Mercury.example.test"],
      ["darwin", "MacBook-Pro"],
      ["linux", "mars"],
      ["linux", "unknown"],
    ]) {
      const destination = join(temp, hostname);
      const directory = join(destination, ".agent-browser");
      mkdirSync(directory, { recursive: true });
      for (const parent of ["containers", "mise/conf.d", "services", "systemd"])
        mkdirSync(join(destination, ".config", parent), { recursive: true });
      const target = join(directory, "config.json");
      const existing = {
        timeout: 5000,
        cdp: "ws://previous.example.test/chromium",
        ...(platform === "darwin" && {
          executablePath: "/Applications/Chromium.app/Contents/MacOS/Chromium",
        }),
      };
      writeFileSync(target, JSON.stringify(existing));
      const isWorkstation = platform === "darwin" || hostname.startsWith("Mercury");
      const apply = (services) => {
        execFileSync(
          "chezmoi",
          [
            "--source",
            root,
            "--config",
            "/dev/null",
            "--config-format",
            "toml",
            "--destination",
            destination,
            "--persistent-state",
            join(destination, "state.boltdb"),
            "--cache",
            join(temp, "cache"),
            "--override-data",
            JSON.stringify({
              chezmoi: { os: platform, hostname },
              ...(platform === "linux" ? { homelabInventory: { ...inventory, services } } : {}),
              services: {
                "agent-browser": { port: 14848 },
                browserless: { port: 19222 },
                syncthing: { port: 18384 },
                traefik: { port: 18443 },
              },
            }),
            "apply",
            ...(isWorkstation ? [directory, join(destination, ".config/services")] : []),
            join(destination, ".config/mise/conf.d"),
            ...(platform === "darwin"
              ? []
              : [
                  ...(isWorkstation || hostname === "mars"
                    ? [join(destination, ".config/systemd/user")]
                    : []),
                  join(destination, ".config/containers/systemd"),
                  join(destination, ".config/traefik"),
                ]),
          ],
          {
            env: {
              ...process.env,
              PATH: `${root}tests/bin:${process.env.PATH}`,
            },
            stdio: "pipe",
          },
        );
      };
      apply(inventory.services);
      const actual = JSON.parse(readFileSync(target, "utf8"));
      const browserlessCompose = join(destination, ".config/services/browserless/compose.yaml");
      const browserlessQuadlet = join(
        destination,
        ".config/containers/systemd/browserless.container",
      );
      const proxy = join(destination, ".config/containers/systemd/traefik.container");
      const streaming = join(destination, ".config/containers/systemd/romm-streaming.container");
      assert.equal(existsSync(streaming), platform === "linux" && hostname === "mars");
      const yaml = (path) =>
        JSON.parse(
          execFileSync(
            "chezmoi",
            [
              "--config",
              "/dev/null",
              "--config-format",
              "toml",
              "execute-template",
              "--with-stdin",
              "{{ .chezmoi.stdin | fromYaml | toJson }}",
            ],
            { input: readFileSync(path), encoding: "utf8" },
          ),
        );
      if (platform === "darwin") {
        assert.deepEqual(actual, { timeout: 5000, cdp: "ws://127.0.0.1:19222/chromium" });
        const browserless = yaml(browserlessCompose).services.browserless;
        assert.equal(browserless.network_mode, "host");
        assert.equal(browserless.environment.HOST, "127.0.0.1");
        assert.equal(browserless.environment.PORT, "19222");
        assert.equal(existsSync(browserlessQuadlet), false);
        assert.equal(existsSync(proxy), false);
      } else if (hostname.startsWith("Mercury")) {
        assert.deepEqual(actual, { timeout: 5000, cdp: "ws://127.0.0.1:19222/chromium" });
        assert.equal(statSync(target).mode & 0o777, 0o600);
        assert.match(
          readFileSync(join(destination, ".config/systemd/user/agent-browser.service"), "utf8"),
          /--port 14848 --allowed-origins https:\/\/browser.example.test/,
        );
        assert.match(readFileSync(browserlessQuadlet, "utf8"), /Environment=PORT=19222/);
        assert.equal(existsSync(browserlessCompose), false);
        const agents = join(destination, ".config/systemd/user/default.target.d/agents.conf");
        assert.match(readFileSync(agents, "utf8"), /^Wants=agent-browser\.service$/m);
        const routes = yaml(join(destination, ".config/traefik/routes.yaml")).http;
        assert.deepEqual(Object.keys(routes.routers), ["agent-browser", "syncthing"]);
        for (const router of Object.values(routes.routers)) {
          assert.deepEqual(router.entryPoints, ["websecure"]);
        }
        assert.equal(routes.routers["agent-browser"].rule, "Host(`browser.example.test`)");
        assert.equal(
          routes.services["agent-browser"].loadBalancer.servers[0].url,
          "http://127.0.0.1:14848",
        );
        assert.equal(
          routes.services.syncthing.loadBalancer.servers[0].url,
          "http://127.0.0.1:18384",
        );
        assert.equal(routes.services.syncthing.loadBalancer.passHostHeader, false);
        assert.deepEqual(
          yaml(join(destination, ".config/traefik/traefik.yaml")).entryPoints.websecure,
          {
            address: "127.0.0.1:18443",
            http: { tls: { certResolver: "cloudflare" } },
          },
        );
        assert.match(
          readFileSync(join(destination, ".config/containers/systemd/traefik.container"), "utf8"),
          /Volume=%h\/.config\/traefik:\/etc\/traefik:ro,Z/,
        );
        apply({ "mercury/syncthing": inventory.services["mercury/syncthing"] });
        assert.equal(existsSync(agents), false);
        assert.equal(existsSync(browserlessQuadlet), false);
        assert.equal(
          existsSync(join(destination, ".config/systemd/user/agent-browser.service")),
          false,
        );
        assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), { timeout: 5000 });
        const routesPath = join(destination, ".config/traefik/routes.yaml");
        assert.deepEqual(Object.keys(yaml(routesPath).http.routers), ["syncthing"]);
        assert.equal(existsSync(proxy), true);
        apply({});
        for (const path of [
          agents,
          proxy,
          routesPath,
          join(destination, ".config/traefik/traefik.yaml"),
        ]) {
          assert.equal(existsSync(path), false, path);
        }
      } else {
        assert.deepEqual(actual, existing);
        assert.equal(existsSync(proxy), hostname === "mars");
        if (hostname === "mars") {
          const routes = yaml(join(destination, ".config/traefik/routes.yaml")).http;
          assert.deepEqual(Object.keys(routes.routers), ["punktfunk"]);
          assert.equal(routes.routers.punktfunk.rule, "Host(`punktfunk.mars.example.test`)");
          assert.deepEqual(routes.services.punktfunk.loadBalancer, {
            servers: [{ url: "https://127.0.0.1:47992" }],
            serversTransport: "punktfunk",
          });
          assert.deepEqual(routes.serversTransports, { punktfunk: { insecureSkipVerify: true } });
        }
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
