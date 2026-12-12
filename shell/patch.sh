#!/usr/bin/env bash
# Inject the test shell overlay into the upstream checkout used by CI.
set -euo pipefail
VA="${VA_ROOT:-shell/vendor/VirtualApp}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
python3 "$SCRIPT_DIR/patch_startup.py" "$VA/VirtualApp"
python3 "$SCRIPT_DIR/patch_arm64.py" "$VA/VirtualApp"
