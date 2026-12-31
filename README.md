# Dotfiles

Workstation and agent configuration for macOS and Linux, managed with
[chezmoi](https://www.chezmoi.io/) and [Mise](https://mise.jdx.dev/).

## Setup

On Apple Silicon Macs, install [standalone Mise](https://mise.jdx.dev/installing-mise.html#macos),
add `~/.local/bin` to `PATH`, sign in to the App Store, enable 1Password's SSH
agent and install [Orca](https://github.com/stablyai/orca/releases/latest), which
updates itself. Linux hosts get Mise from their image. On the Mac and Mercury,
set Fnox's `OP_SERVICE_ACCOUNT_TOKEN` in `~/.config/fnox/service-account.toml`,
from that host's own service account with read access to the Automation vault
only.

From this checkout, run `mise trust`, then `mise run setup` to clone the sibling
[Agents repository](https://github.com/maxexcloo/agents) (skipped on Mars),
install tools and render the service configuration.

- **macOS** — Start OrbStack, then run `mise bootstrap compose apply`.
- **Mercury** — The [Homelab repository](https://github.com/maxexcloo/homelab)
  installs and starts 1Password Connect.
- **Mars** — No local services to start; `setup` installs only the core CLI tools.

Run `mise run setup:finish` after starting the services. On macOS this also sets
Fish as the login shell and stops the Mac sleeping on mains power. If Dock
settings changed, run `killall Dock`.

## Updates

Run `mise exec -- chezmoi apply` after pulling dotfiles. On Linux, templates read
the current Homelab inventory from `../homelab/inventory.json` when that checkout
exists and GitHub otherwise, so other hosts need a connection.

Run `mise run homelab:sync` after pulling Homelab to update its SSH aliases,
kubeconfig and talosconfig on this machine.

Run the platform's `update-*` task; `mise tasks` lists them.

Run `mise run orca:sync` from this checkout with Orca closed to apply changed Orca
settings or prompts.

On macOS, run `mise run orca:plugins` with Orca open to install missing Orca plugins.

On rpm-ostree hosts, reboot when ready to activate the staged image. On other
Linux hosts, use the distribution's updater for OS updates.

### iOS, iPadOS & tvOS

Unlock the Xcode-paired device and run the task; it reviews every reachable
device of that type in turn. The apps live in
`home/dot_config/device-review/device-review.json`; set `sync` to keep an
app open until you confirm the step.

Wake the Apple TV first: it refuses to open apps while asleep. The tvOS review
skips the update pages, which tvOS cannot open, so check
Settings > System > Software Updates on the Apple TV.

## Shared Tools & Tasks

To install only the shared Mise tools, apply `~/.config/mise` with chezmoi and run
`mise install`.

In GitHub Actions, call a reusable workflow to run `mise run check`:

```yaml
jobs:
  check:
    name: Check
    uses: maxexcloo/dotfiles/.github/workflows/reusable-check.yaml@main
    with:
      tools: ruff shellcheck
```

`reusable-home-assistant-check.yaml` also installs jq, Ruff and uv, and runs the HACS
and Hassfest validators. Callers set their own triggers, permissions and
concurrency.

`test:python` runs a repository's tests with unittest. In a Home Assistant
integration it runs pytest instead, with `requirements-test.txt` and the manifest's
`requirements`.

For other jobs, use `maxexcloo/dotfiles/.github/actions/mise@main`. Both take:

- `tools` — Extra tools.
- `project-tools: true` — Also install the project's own tools.

The tools `check:base` needs are always included; the action skips them with
`base-tools: false`.

To publish an image from a checked-out repository and deploy it, call both of these
from a job with `packages: write`:

```yaml
- id: image
  name: Publish Image
  uses: maxexcloo/dotfiles/.github/actions/publish-image@main
- name: Deploy Through Kubelab
  uses: maxexcloo/dotfiles/.github/actions/deploy-kubelab@main
  with:
    token: ${{ secrets.KUBELAB_TOKEN }}
    version: ${{ steps.image.outputs.version }}
```

- `publish-image` pushes `ghcr.io/<repository>` to GHCR, tagged `latest` and with the
  UTC date and run number. It outputs `version` and `digest`.
- `deploy-kubelab` updates the image's tag through a Kubelab pull request, then merges
  it and waits. It does nothing when Kubelab already deploys that version or newer.
  `extra-images` takes more `repository=tag` lines. It outputs `changed` and `pr`.

Each `action.yaml` describes the other inputs.

Run `mise run hooks:install` in a repository to install its `hk.pkl` hooks, or a
staged formatting check when it has none.

## Dependency Updates

Extend `github>maxexcloo/dotfiles//renovate/default.json5` in `renovate.json5`.
Home Assistant integrations also extend
`github>maxexcloo/dotfiles//renovate/home-assistant.json5`.

## Licence

AGPL-3.0 — see [LICENSE](LICENSE).
