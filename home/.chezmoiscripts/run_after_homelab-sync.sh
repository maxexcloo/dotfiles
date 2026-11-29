#!/bin/sh
set -eu

homelab=$CHEZMOI_WORKING_TREE/../homelab
[ -d "$homelab" ] && command -v mise >/dev/null || exit 0

# shellcheck disable=SC2016 # The detached shell expands these variables.
nohup sh -c '
  homelab=$1
  tasks=$(mise -C "$homelab" tasks ls --no-global --name-only) || exit 0
  for task in sync:ssh sync:clusters; do
    if printf "%s\n" "$tasks" | grep -Fxq "$task"; then
      if ! mise -C "$homelab" run "$task"; then
        logger -t chezmoi-homelab "$task failed"
      fi
    fi
  done
' sh "$homelab" </dev/null >/dev/null 2>&1 &
