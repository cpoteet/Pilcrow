#!/bin/zsh
# Builds Pilcrow and puts it in /Applications.
set -euo pipefail
ROOT="${0:A:h}"
env -u PILCROW_APP -u PILCROW_RELEASE PILCROW_BUILD_ONLY=1 "$ROOT/build.sh"
codesign --verify "$ROOT/dist/Pilcrow.app"
if pgrep -x Pilcrow >/dev/null; then
  osascript -e 'tell application id "com.siolon.pilcrow" to quit' >/dev/null 2>&1 || true
  for _ in {1..150}; do pgrep -x Pilcrow >/dev/null || break; sleep 0.1; done
  if pgrep -x Pilcrow >/dev/null; then
    echo "✗ Pilcrow is still open. Quit it and try again."
    exit 1
  fi
fi
rm -rf /Applications/Pilcrow.app
cp -R "$ROOT/dist/Pilcrow.app" /Applications/Pilcrow.app
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f /Applications/Pilcrow.app >/dev/null 2>&1 || true
open /Applications/Pilcrow.app
echo "Installed: /Applications/Pilcrow.app"
