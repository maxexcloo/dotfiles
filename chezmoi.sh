#!/bin/sh
set -eu

if [ "$(uname -s)" = Linux ]; then
  inventory=$(curl -fsSL https://raw.githubusercontent.com/maxexcloo/homelab/main/inventory.json)
  set -- --override-data "{\"homelabInventory\":$inventory}" "$@"
fi

exec chezmoi --source "$(dirname "$0")" "$@"
