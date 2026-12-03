# Dotfiles

Workstation and agent configuration for macOS and Linux, managed with
[chezmoi](https://www.chezmoi.io/) and [Mise](https://mise.jdx.dev/).

## Setup

On Apple Silicon Macs, install [standalone Mise](https://mise.jdx.dev/installing-mise.html#macos),
add `~/.local/bin` to `PATH`, sign in to the App Store and enable 1Password's SSH
agent. Linux hosts get Mise from their image. On Linux, set Fnox's
`OP_SERVICE_ACCOUNT_TOKEN` in `~/.config/fnox/service-account.toml`.

From this checkout, run `mise trust`, then `mise run setup` to clone the sibling
[Agents repository](https://github.com/maxexcloo/agents), install tools and render
the service configuration.

- **macOS** — Run `docker compose up -d` in `browserless` and
  `onepassword-connect` under `~/.config/services`.
- **Mercury** — Install the Connect Quadlets from
  `~/.config/services/onepassword-connect` into `/etc/containers/systemd`, reload
  systemd, and start `onepassword-connect-api` and `onepassword-connect-sync`.

Run `mise run setup:finish` after starting the services. On macOS this also sets
Fish as the login shell. If Dock settings changed, run `killall Dock`.

## Updates

Run `mise exec -- ./chezmoi.sh apply` from this checkout after pulling dotfiles.
Use the wrapper for `diff` and `status` on Linux too.

| Platform | Command                  |
| -------- | ------------------------ |
| macOS    | `mise run update-mac`    |
| Linux    | `mise run update-linux`  |
| iOS      | `mise run update-ios`    |
| iPadOS   | `mise run update-ipados` |

On rpm-ostree hosts, reboot when ready to activate the staged image. On other
Linux hosts, use the distribution's updater for OS updates.

### iOS & iPadOS

Unlock the Xcode-paired device and run the task. It waits on Software Update
and then App Store updates until each is done, opens every listed app, then
restarts the device.

The apps live in `home/dot_config/mise/ios-review.json`. Set `sync` to keep an
app open until you confirm the step. Apps advance after a five-second countdown.
Press S to make an app wait for you on later runs; the task lists the other keys
when it starts.

## Shared Agent Guidance

Run `mise run setup` as described in [Setup](#setup) to clone the Agents
repository beside this checkout.

## Shared Tools & Tasks

To install only the shared Mise tools, apply `~/.config/mise` with chezmoi and run
`mise install`.
In GitHub Actions, use `maxexcloo/dotfiles/.github/actions/mise@main` with
`with.tools`. Set `project-tools: true` to also install project tools.

## Dependency Updates

Extend `github>maxexcloo/dotfiles//renovate/default.json5` in `renovate.json5`.
Home Assistant integrations also extend
`github>maxexcloo/dotfiles//renovate/home-assistant.json5`.

## Licence

AGPL-3.0 — see [LICENSE](LICENSE).
