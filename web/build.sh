#!/bin/zsh
# Rebuilds the JavaScript in Resources/web from web/src. Needs Node 20 or later.
set -euo pipefail
cd "${0:A:h}"
[[ -d node_modules ]] || npm ci
node build.mjs
