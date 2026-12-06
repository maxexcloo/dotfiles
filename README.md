# Dotfiles

Workstation and host configuration for macOS and Linux, managed with
[chezmoi](https://www.chezmoi.io/) and [Mise](https://mise.jdx.dev/).

## Profiles

`chezmoi init` selects a host profile:

- **personal** — full workstation setup (`macbook-pro`, `mercury`), including
  personal apps, coding agents, Bifrost, 1Password and homelab services.
- **work** — shared shell, editor, CLI/dev tools and agent guardrails with
  prompted Git identity and no personal apps, secrets or homelab services.
- **minimal** — lightweight Linux host setup (`mars`): Fish, core CLI tools and
  that host's services and AppImages.

Keep machine- or employer-specific additions outside this repository in native
local overrides: `~/.config/mise/config.local.toml`, `~/.config/git/local`,
`~/.config/fish/conf.d/local.fish` and `~/.ssh/config.d/`.

## Setup

On Apple Silicon Macs, install [standalone Mise](https://mise.jdx.dev/installing-mise.html#macos),
add `~/.local/bin` to `PATH`, and for `personal` hosts sign in to the App Store
and enable 1Password's SSH agent. Linux hosts get Mise from their image. On
`personal` Linux hosts, set Fnox's `OP_SERVICE_ACCOUNT_TOKEN` in
`~/.config/fnox/service-account.toml`.

From this checkout, run `mise trust`, then `mise run setup` to select the
profile, clone the sibling [Agents repository](https://github.com/maxexcloo/agents)
(skipped on `minimal`), install tools and packages, and render `personal`
service configuration.

For `personal` hosts, start the local services before finishing:

- **macOS** — Start OrbStack, then run `mise bootstrap compose apply`.
- **Mercury** — Install the Connect Quadlets from
  `~/.config/services/onepassword-connect` into `/etc/containers/systemd`, reload
  systemd, and start `onepassword-connect-api` and `onepassword-connect-sync`.

Run `mise run setup:finish` to apply the remaining preferences. On macOS this
also sets Fish as the login shell. If Dock settings changed, run `killall Dock`.

## Updates

Run `mise exec -- ./chezmoi.sh apply` from this checkout after pulling dotfiles.
Use the wrapper for `diff` and `status` on Linux too.

Run the platform's `update-*` task; `mise tasks` lists them.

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
