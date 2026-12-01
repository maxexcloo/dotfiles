# Dotfiles

Workstation and agent configuration for macOS and Linux, managed with
[chezmoi](https://www.chezmoi.io/) and [Mise](https://mise.jdx.dev/).

## Setup

On Apple Silicon Macs, install [standalone Mise](https://mise.jdx.dev/installing-mise.html#macos),
add `~/.local/bin` to `PATH`, sign in to the App Store and enable 1Password's SSH
agent. Linux hosts get Mise from their image. On Linux, set Fnox's
`OP_SERVICE_ACCOUNT_TOKEN` in `~/.config/fnox/service-account.toml`.

From this checkout, install tools and render the service configuration.

```sh
mkdir -p "$HOME/.config"
mise exec chezmoi@latest -- ./chezmoi.sh apply "$HOME/.config/mise"
mise install
mise bootstrap packages apply
mise exec -- ./chezmoi.sh apply --init "$HOME/.config/fnox" "$HOME/.config/services"
```

- **macOS** — Run `docker compose up -d` in `browserless` and
  `onepassword-connect` under `~/.config/services`.
- **Mercury** — Install the Connect Quadlets from
  `~/.config/services/onepassword-connect` into `/etc/containers/systemd`, reload
  systemd, and start `onepassword-connect-api` and `onepassword-connect-sync`.

Finish setup with `mise exec -- ./chezmoi.sh apply`. On macOS, run
`mise bootstrap macos defaults apply`. If Dock settings changed, run `killall Dock`.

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

Keep the app list in `~/.config/ios-review/apps.json`. Set `normalText` to text
from the app's usual opening screen, or `sync` to keep the app open until you
confirm the step. Apps advance after a five-second countdown. Press S to save
`pause` so an app waits for you on later runs; the task lists the other keys
when it starts.

```json
{
  "iOS": [
    { "name": "Calculator", "bundle": "com.apple.calculator", "normalText": ["AC"] },
    {
      "name": "Pocket Casts",
      "bundle": "au.com.shiftyjelly.podcasts",
      "sync": "Let it sync and check downloads"
    }
  ]
}
```

## Shared Agent Guidance

Clone the [Agents repository](https://github.com/maxexcloo/agents) beside this
checkout before applying dotfiles.

## Shared Tools & Tasks

Apply `~/.config/mise` and run `mise install` as shown in Setup.
In GitHub Actions, use `maxexcloo/dotfiles/.github/actions/mise@main` with
`with.tools`. Set `project-tools: true` to also install project tools.

## Dependency Updates

Extend `github>maxexcloo/dotfiles//renovate/default.json5` in `renovate.json5`.
Home Assistant integrations also extend
`github>maxexcloo/dotfiles//renovate/home-assistant.json5`.

## Licence

AGPL-3.0 — see [LICENSE](LICENSE).
