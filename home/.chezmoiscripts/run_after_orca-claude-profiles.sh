#!/bin/sh
# Orca gives each Claude account profile its own copies of settings.json and
# .claude.json, so apply the same templates to every profile copy.
set -eu

sync() {
  [ -f "$2" ] || return 0
  updated=$(chezmoi execute-template --with-stdin --file "$CHEZMOI_SOURCE_DIR/$1" <"$2")
  printf '%s\n' "$updated" | cmp -s - "$2" || printf '%s\n' "$updated" >"$2"
}

for profile in "$HOME/Library/Application Support/orca/claude-profiles"/*/home "${XDG_CONFIG_HOME:-$HOME/.config}/orca/claude-profiles"/*/home; do
  sync dot_claude/modify_private_settings.json "$profile/settings.json"
  sync modify_private_dot_claude.json "$profile/.claude.json"
done
