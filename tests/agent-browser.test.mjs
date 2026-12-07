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
        "mercury/dsh": {
          machine: "mercury",
          hostname: "dsh.example.test",
          hostnames: ["dsh.example.test", "code.example.test"],
          port: 443,
          scheme: "https",
          url: "https://dsh.example.test",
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
      const runsDsh = platform === "linux" && hostname.startsWith("Mercury");
      const destination = join(temp, hostname);
      const directory = join(destination, ".agent-browser");
      mkdirSync(directory, { recursive: true });
      for (const parent of ["containers", "dsh", "mise/conf.d", "services", "systemd"])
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
      const dataFile = join(temp, `${hostname}.json`);
      const fetchLog = join(temp, `${hostname}.fetches`);
      writeFileSync(
        dataFile,
        JSON.stringify({
          chezmoi: { os: platform, hostname },
          services: {
            "agent-browser": { port: 14848 },
            browserless: { port: 19222 },
            dsh: { port: 13080 },
            syncthing: { port: 18384 },
            traefik: { port: 18443 },
          },
        }),
      );
      const isWorkstation = platform === "darwin" || hostname.startsWith("Mercury");
      const apply = (services) => {
        writeFileSync(fetchLog, "");
        execFileSync(
          join(root, "chezmoi.sh"),
          [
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
            "--override-data-file",
            dataFile,
            "apply",
            ...(isWorkstation ? [directory, join(destination, ".config/services")] : []),
            ...(platform === "linux" && isWorkstation ? [join(destination, ".config/dsh")] : []),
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
              HOMELAB_TEST_FETCH_LOG: fetchLog,
              HOMELAB_TEST_INVENTORY: JSON.stringify({ ...inventory, services }),
              HOMELAB_TEST_UNAME: platform === "linux" ? "Linux" : "Darwin",
            },
          },
        );
        assert.equal(readFileSync(fetchLog, "utf8"), platform === "linux" ? "fetch\n" : "");
      };
      apply(inventory.services);
      const actual = JSON.parse(readFileSync(target, "utf8"));
      const browserlessCompose = join(destination, ".config/services/browserless/compose.yaml");
      const browserlessQuadlet = join(
        destination,
        ".config/containers/systemd/browserless.container",
      );
      const dsh = join(destination, ".config/systemd/user/dsh.service");
      assert.equal(existsSync(join(destination, ".config/dsh/bifrost.yaml")), runsDsh);
      assert.equal(existsSync(join(destination, ".config/dsh/fnox.toml")), runsDsh);
      assert.equal(existsSync(join(destination, ".config/mise/conf.d/dsh.toml")), runsDsh);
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
        assert.equal(existsSync(dsh), false);
        assert.equal(existsSync(proxy), false);
      } else if (hostname.startsWith("Mercury")) {
        assert.deepEqual(actual, { timeout: 5000, cdp: "ws://127.0.0.1:19222/chromium" });
        assert.equal(statSync(target).mode & 0o777, 0o600);
        const unit = readFileSync(dsh, "utf8");
        assert.match(
          unit,
          /--port 13080 --public-url https:\/\/dsh.example.test\/ --trusted-host dsh.example.test --trusted-host code.example.test/,
        );
        assert.match(
          readFileSync(join(destination, ".config/systemd/user/agent-browser.service"), "utf8"),
          /--port 14848 --allowed-origins https:\/\/browser.example.test/,
        );
        assert.match(readFileSync(browserlessQuadlet, "utf8"), /Environment=PORT=19222/);
        assert.equal(existsSync(browserlessCompose), false);
        const agents = join(destination, ".config/systemd/user/default.target.d/agents.conf");
        assert.match(readFileSync(agents, "utf8"), /Wants=agent-browser.service dsh.service/);
        const routes = yaml(join(destination, ".config/traefik/routes.yaml")).http;
        assert.deepEqual(Object.keys(routes.routers), ["agent-browser", "dsh", "syncthing"]);
        for (const router of Object.values(routes.routers)) {
          assert.deepEqual(router.entryPoints, ["websecure"]);
        }
        assert.equal(
          routes.routers.dsh.rule,
          "Host(`dsh.example.test`) || Host(`code.example.test`)",
        );
        assert.equal(routes.routers["agent-browser"].rule, "Host(`browser.example.test`)");
        assert.equal(routes.services.dsh.loadBalancer.servers[0].url, "http://127.0.0.1:13080");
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
        apply({ "mercury/dsh": inventory.services["mercury/dsh"] });
        assert.match(readFileSync(agents, "utf8"), /^Wants=dsh\.service$/m);
        assert.equal(existsSync(browserlessQuadlet), false);
        assert.equal(
          existsSync(join(destination, ".config/systemd/user/agent-browser.service")),
          false,
        );
        assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), { timeout: 5000 });
        const routesPath = join(destination, ".config/traefik/routes.yaml");
        assert.deepEqual(Object.keys(yaml(routesPath).http.routers), ["dsh"]);
        assert.equal(existsSync(proxy), true);
        apply({});
        for (const path of [
          agents,
          dsh,
          join(destination, ".config/dsh/bifrost.yaml"),
          join(destination, ".config/dsh/fnox.toml"),
          join(destination, ".config/mise/conf.d/dsh.toml"),
          proxy,
          routesPath,
          join(destination, ".config/traefik/traefik.yaml"),
        ]) {
          assert.equal(existsSync(path), false, path);
        }
      } else {
        assert.deepEqual(actual, existing);
        assert.equal(existsSync(dsh), false);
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
