#!/bin/sh
# Orca gives each Claude account profile its own copies of settings.json and
# .claude.json, so apply the same templates to every profile copy.
set -eu
umask 077

sync() {
  tmp=$(mktemp "$2.XXXXXX")
  trap 'rm -f "$tmp"' EXIT INT TERM
  if [ -f "$2" ]; then
    chezmoi execute-template --with-stdin --file "$CHEZMOI_SOURCE_DIR/$1" <"$2" >"$tmp"
    if cmp -s "$tmp" "$2"; then
      rm -f "$tmp"
    else
      mv -f "$tmp" "$2"
    fi
  else
    chezmoi execute-template --with-stdin --file "$CHEZMOI_SOURCE_DIR/$1" </dev/null >"$tmp"
    mv -f "$tmp" "$2"
  fi
  trap - EXIT INT TERM
}

for profile in "$HOME/Library/Application Support/orca/claude-profiles"/*/home "$HOME/.orca/claude-profiles"/*/home; do
  [ -d "$profile" ] || continue
  sync dot_claude/modify_private_settings.json "$profile/settings.json"
  sync modify_private_dot_claude.json "$profile/.claude.json"
done
