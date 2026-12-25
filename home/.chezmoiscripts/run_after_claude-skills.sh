#!/bin/sh
# Symlink personal skills into ~/.claude/skills so Claude reads them live.
set -eu

personal=$HOME/.agents/skills/personal
target=$HOME/.claude/skills
[ -d "$personal" ] || exit 0
mkdir -p "$target"

for entry in "$target"/*; do
  [ -L "$entry" ] || continue
  dest=$(readlink "$entry")
  case "$dest" in
  "$personal"/*)
    [ -f "$dest/SKILL.md" ] || rm -f "$entry"
    ;;
  esac
done

for skill in "$personal"/*; do
  [ -f "$skill/SKILL.md" ] || continue
  name=$(basename "$skill")
  ln -sfn "$skill" "$target/$name"
done
