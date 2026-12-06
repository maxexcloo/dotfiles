#!/bin/sh
set -eu

config="${XDG_CONFIG_HOME:-$HOME/.config}/chezmoi/chezmoi.toml"
prev=""
for arg in "$@"; do
  case "$prev" in
  -c | --config) config="$arg" ;;
  esac
  case "$arg" in
  --config=*) config="${arg#--config=}" ;;
  esac
  prev="$arg"
done

is_work=false
if [ -f "$config" ] && grep -Eq '^[[:space:]]*profile[[:space:]]*=[[:space:]]*"work"' "$config"; then
  is_work=true
fi

if [ "$(uname -s)" = Linux ] && [ "$is_work" = false ]; then
  inventory=$(curl -fsSL https://raw.githubusercontent.com/maxexcloo/homelab/main/inventory.json)
  set -- --override-data "{\"homelabInventory\":$inventory}" "$@"
fi

exec chezmoi --source "$(dirname "$0")" "$@"
