#!/bin/zsh
# Runs the Swift checks, a full compile of the app, and (when Node is
# installed) the Markdown engine's tests.
set -euo pipefail
ROOT="${0:A:h}"
OUT="$ROOT/.build/tests"
mkdir -p "$OUT"
FLAGS=(-target arm64-apple-macos14.5 -swift-version 6)

echo "▶ Swift tests"
# Tests/main.swift is a small program of checks.
xcrun swiftc "${FLAGS[@]}" \
  "$ROOT/Sources/Credits.swift" \
  "$ROOT/Sources/FileOps.swift" \
  "$ROOT/Sources/JSLiteral.swift" \
  "$ROOT/Sources/Pictures.swift" \
  "$ROOT/Sources/StateStore.swift" \
  "$ROOT/Sources/UpdateChecker.swift" \
  "$ROOT/Tests/main.swift" \
  -o "$OUT/CoreTests"
"$OUT/CoreTests"

echo "▶ Full compile"
xcrun swiftc "${FLAGS[@]}" "$ROOT"/Sources/*.swift -o "$OUT/PilcrowCompileCheck"
echo "✓ Compiles"

if command -v node >/dev/null && [[ -d "$ROOT/web/node_modules" ]]; then
  echo "▶ Markdown engine tests"
  (cd "$ROOT/web" && npm test --silent)
else
  echo "• Skipped the JavaScript tests (run ./web/build.sh once to install them)"
fi
