#!/bin/sh
# Install Orca's skills with this host's Orca so they match its binary.
set -eu

# Prefer the installed CLI over the session's ORCA_CLI_COMMAND, which can name a
# version about to be replaced. Skip GNOME's screen reader (/usr/bin/orca) and the
# running version's launcher (~/.orca/cli/bin/orca), which goes stale until a restart.
resolve() {
  for candidate in "$@"; do
    [ -n "$candidate" ] || continue
    path=$(command -v "$candidate" 2>/dev/null) || continue
    [ -x "$path" ] || continue
    case $path in
    /usr/bin/orca | "$HOME/.orca/cli/bin/orca") continue ;;
    esac
    printf '%s\n' "$path"
    return 0
  done
  return 1
}

if ! cli=$(resolve orca-ide "$HOME/.local/bin/orca" orca); then
  echo "Orca CLI not found; skipping Orca skills."
  exit 0
fi

"$cli" skills install --agent universal --skill orca-cli --skill orchestration
