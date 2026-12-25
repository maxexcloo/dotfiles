# Dotfiles

Workstation and agent configuration for macOS and Linux, managed with
[chezmoi](https://www.chezmoi.io/) and [Mise](https://mise.jdx.dev/).

## Setup

On Apple Silicon Macs, install [standalone Mise](https://mise.jdx.dev/installing-mise.html#macos),
add `~/.local/bin` to `PATH`, sign in to the App Store, enable 1Password's SSH
agent and install [Orca](https://github.com/stablyai/orca/releases/latest), which
updates itself. Linux hosts get Mise from their image. On Mercury, set Fnox's
`OP_SERVICE_ACCOUNT_TOKEN` in `~/.config/fnox/service-account.toml`.

From this checkout, run `mise trust`, then `mise run setup` to clone the sibling
[Agents repository](https://github.com/maxexcloo/agents) (skipped on Mars),
install tools and render the service configuration.

- **macOS** — Start OrbStack, then run `mise bootstrap compose apply`.
- **Mercury** — Install the Connect Quadlets from
  `~/.config/services/onepassword-connect` into `/etc/containers/systemd`, reload
  systemd, and start `onepassword-connect-api` and `onepassword-connect-sync`.
- **Mars** — No local services to start; `setup` installs only the core CLI tools.

Run `mise run setup:finish` after starting the services. On macOS this also sets
Fish as the login shell and stops the Mac sleeping on mains power. If Dock
settings changed, run `killall Dock`.

## Agent Sandbox

A smolvm VM where agents run without prompts. It reaches the internet and
Bifrost but not local files, the LAN or the tailnet. It uses these dotfiles
without 1Password; the host adds the Bifrost and GitHub keys to its requests.

1. On Linux, install smolvm with its [installer](https://github.com/smol-machines/smolvm#install)
   using `--no-modify-path`; Mise can't unpack it. Run it again to update.
2. Run `mise run sandbox`, again after a reboot. The first start takes several minutes.
3. In Orca, import the `sandbox` host under Settings → SSH.
4. Sign in to Claude and Antigravity from a sandbox terminal.

Choose the sandbox under **Run on** when creating a workspace. Worktrees there
share the VM, its files and its logins. To rebuild it, push any work, then run
`smolvm machine delete --name sandbox` and start again.

## Updates

Run `mise exec -- chezmoi apply --init` after pulling dotfiles. On Linux,
`--init` refreshes the Homelab inventory snapshot that templates read.

Run the platform's `update-*` task; `mise tasks` lists them.

Run `mise run orca:sync` from this checkout with Orca closed to apply changed Orca
settings or prompts.

On rpm-ostree hosts, reboot when ready to activate the staged image. On other
Linux hosts, use the distribution's updater for OS updates.

### iOS & iPadOS

Unlock the Xcode-paired device and run the task. The apps live in
`home/dot_config/mise/ios-review.json`; set `sync` to keep an app open until you
confirm the step.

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
