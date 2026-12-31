import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));

// Runs chezmoi on this source, without the host's configuration and with curl and fnox stubbed.
// The working tree has no sibling Homelab checkout by default, so its inventory comes from curl.
export const chezmoi = (args, { env = {}, input = "", inventory, override = {} } = {}) =>
  execFileSync(
    "chezmoi",
    [
      "--source",
      root,
      "--config",
      "/dev/null",
      "--config-format",
      "toml",
      "--override-data",
      JSON.stringify({
        ...override,
        chezmoi: { workingTree: "/nonexistent/dotfiles", ...override.chezmoi },
      }),
      ...args,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${root}tests/bin:${process.env.PATH}`,
        ...(inventory && { HOMELAB_TEST_INVENTORY: JSON.stringify(inventory) }),
        ...env,
      },
      input,
      stdio: "pipe",
    },
  );

export const render = (path, override, inventory) =>
  chezmoi(["execute-template", "--file", join(root, "home", path)], { inventory, override });

// Renders a modify template, which reads the existing file from stdin.
export const modify = (path, input, override) =>
  chezmoi(["execute-template", "--with-stdin", "--file", join(root, "home", path)], {
    input,
    override,
  });

export const parseYaml = (input) =>
  JSON.parse(
    chezmoi(["execute-template", "--with-stdin", "{{ .chezmoi.stdin | fromYaml | toJson }}"], {
      input,
    }),
  );

// Returns the script of a shared Mise task.
export const taskScript = (file, task) =>
  readFileSync(join(root, `home/dot_config/mise/tasks/${file}.toml`), "utf8")
    .split(`["${task}"]\n`)[1]
    .match(/^run = (?:'''\n([\s\S]*?)'''|'(.*)')/m)
    .slice(1)
    .find(Boolean);

// Returns the script of a composite action's step, which must not be the last.
export const stepScript = (action, step) =>
  readFileSync(join(root, `.github/actions/${action}/action.yaml`), "utf8")
    .split(`name: ${step}\n`)[1]
    .match(/run: \|\n([\s\S]*?)\n {4}- /)[1]
    .replace(/^ {8}/gm, "");
