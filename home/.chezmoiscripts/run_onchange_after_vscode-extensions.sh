#!/bin/sh
# Install declared VS Code extensions when the list changes.
set -eu

if ! code=$(command -v code 2>/dev/null); then
  echo "VS Code CLI not found; skipping extensions."
  exit 0
fi

installed=$("$code" --list-extensions | tr '[:upper:]' '[:lower:]')

while IFS= read -r extension; do
  [ -n "$extension" ] || continue
  lower=$(printf '%s\n' "$extension" | tr '[:upper:]' '[:lower:]')
  if ! printf '%s\n' "$installed" | grep -Fxq "$lower"; then
    "$code" --install-extension "$extension"
  fi
done <<'EOF'
bennycode.sort-everything
charliermarsh.ruff
github.github-vscode-theme
ms-azuretools.vscode-containers
ms-python.debugpy
ms-python.python
ms-python.vscode-pylance
ms-python.vscode-python-envs
ms-vscode-remote.remote-containers
ms-vscode-remote.remote-ssh
ms-vscode-remote.remote-ssh-edit
ms-vscode.cpptools
ms-vscode.remote-explorer
opentofu.vscode-opentofu
platformio.platformio-ide
rangav.vscode-thunder-client
redhat.vscode-xml
redhat.vscode-yaml
EOF
