#!/bin/sh
# Symlink shared and personal skills into ~/.claude/skills so Claude reads them live.
set -eu

skills=$HOME/.agents/skills
target=$HOME/.claude/skills
[ -d "$skills" ] || exit 0
mkdir -p "$target"

for entry in "$target"/*; do
  [ -L "$entry" ] || continue
  dest=$(readlink "$entry")
  case "$dest" in
  "$skills"/*)
    [ -f "$dest/SKILL.md" ] || rm -f "$entry"
    ;;
  esac
done

for root in "$skills" "$skills/personal"; do
  [ -d "$root" ] || continue
  for skill in "$root"/*; do
    [ -f "$skill/SKILL.md" ] || continue
    name=$(basename "$skill")
    ln -sfn "$skill" "$target/$name"
  done
done
