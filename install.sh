#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="${GTASK_BIN_DIR:-$HOME/.local/bin}"
INSTALL_SKILL="${GTASK_INSTALL_SKILL:-0}"

echo "==> Checking prerequisites"
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Error: gemini-task-bridge (gtask) only supports macOS." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 20) is required." >&2
  exit 1
fi

echo "==> Compiling native Swift Accessibility helper (bin/gemini-ax)"
if command -v swiftc >/dev/null 2>&1; then
  node "$ROOT_DIR/bin/gtask.mjs" build-ax
else
  echo "Warning: swiftc not found. Install Xcode Command Line Tools (xcode-select --install) and run 'gtask build-ax' for fast native AX support."
fi

echo "==> Linking gtask into $BIN_DIR"
mkdir -p "$BIN_DIR"
chmod +x "$ROOT_DIR/bin/gtask.mjs"
ln -sf "$ROOT_DIR/bin/gtask.mjs" "$BIN_DIR/gtask"

case ":${PATH}:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo "Note: $BIN_DIR is not in your PATH. Add this to ~/.zshrc:"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
    ;;
esac

if [[ "$INSTALL_SKILL" == "1" ]]; then
  echo "==> Installing agent skill"
  node "$ROOT_DIR/bin/gtask.mjs" install-skill
fi

echo "==> Running environment check (gtask doctor)"
"$BIN_DIR/gtask" doctor || true
