#!/bin/sh
# Orca seeds each Claude account profile with a copy of settings.json, so apply
# the same preferences template to every profile copy.
set -eu

template="$CHEZMOI_SOURCE_DIR/dot_claude/modify_private_settings.json"

for settings in "$HOME/Library/Application Support/orca/claude-profiles"/*/home/settings.json "${XDG_CONFIG_HOME:-$HOME/.config}/orca/claude-profiles"/*/home/settings.json; do
  [ -f "$settings" ] || continue
  updated=$(chezmoi execute-template --with-stdin --file "$template" <"$settings")
  printf '%s\n' "$updated" | cmp -s - "$settings" || printf '%s\n' "$updated" >"$settings"
done
