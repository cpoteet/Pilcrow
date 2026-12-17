#!/bin/zsh
# Builds dist/Pilcrow.app with the Command Line Tools' swiftc. No Xcode, no
# Swift Package Manager, no Node: the editor's JavaScript is prebuilt in
# Resources/web (rebuild it with web/build.sh after changing web/src).
#
#   ./build.sh                 build, then launch
#   PILCROW_BUILD_ONLY=1 ./build.sh
#   PILCROW_APP=/path/Pilcrow.app  build there instead of dist/, without launching
#   PILCROW_RELEASE=1          with the hardened runtime (release.sh)
#   PILCROW_DEBUG=1 ./build.sh  Safari's Web Inspector can attach to the page
set -euo pipefail

ROOT="${0:A:h}"
BUILD_DIR="$ROOT/.build/app"
APP="${PILCROW_APP:-$ROOT/dist/Pilcrow.app}"
EXECUTABLE="$APP/Contents/MacOS/Pilcrow"

# A running copy from this folder would keep the old binary in use. Asked to
# quit, it first saves what was typed a moment ago.
if pgrep -f "^$APP/Contents/MacOS/Pilcrow" >/dev/null; then
  echo "Closing the running Pilcrow…"
  osascript -e 'tell application id "com.siolon.pilcrow" to quit' >/dev/null 2>&1 || true
  for _ in {1..120}; do
    pgrep -f "^$APP/Contents/MacOS/Pilcrow" >/dev/null || break
    sleep 0.1
  done
  pkill -f "^$APP/Contents/MacOS/Pilcrow" && sleep 0.5 || true
fi

# Only ever replace an app called Pilcrow.
if [[ "$APP" != /*/Pilcrow.app ]] || [[ -e "$APP" && ! -f "$APP/Contents/MacOS/Pilcrow" ]]; then
  echo "✗ $APP isn't a place for Pilcrow.app."
  exit 1
fi
rm -rf "${BUILD_DIR:?}" "${APP:?}"
mkdir -p "$BUILD_DIR" "$APP/Contents/MacOS" "$APP/Contents/Resources"

# Apple silicon only.
FLAGS=(-target arm64-apple-macos14.5 -swift-version 6 -O)
[[ "${PILCROW_DEBUG:-0}" == "1" ]] && FLAGS+=(-D DEBUG)

echo "Compiling…"
xcrun swiftc "${FLAGS[@]}" "$ROOT"/Sources/*.swift -o "$EXECUTABLE"

cp "$ROOT/Resources/Info.plist" "$APP/Contents/Info.plist"
cp -R "$ROOT/Resources/web" "$APP/Contents/Resources/web"
# The license, and those of what is included, go along. About shows both.
cp "$ROOT/LICENSE.md" "$ROOT/NOTICES.md" "$APP/Contents/Resources/"
{
  echo '<meta charset="utf-8"><style>pre{font:10px -apple-system;white-space:pre-wrap}</style><pre>'
  sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e '/^```/d' "$ROOT/LICENSE.md" "$ROOT/NOTICES.md"
  echo '</pre>'
} > "$APP/Contents/Resources/Credits.html"

# The app icon, from the 1024-pixel PNG.
ICONSET="$BUILD_DIR/Pilcrow.iconset"
mkdir -p "$ICONSET"
for size in 16 32 128 256 512; do
  sips -z $size $size "$ROOT/Resources/PilcrowIcon.png" --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) "$ROOT/Resources/PilcrowIcon.png" --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/Pilcrow.icns"

# macOS remembers what an app may open by its signature. An ad hoc one is new with
# every build, and macOS asks again, so use a Developer ID when there is one.
IDENTITY="${PILCROW_SIGNING_IDENTITY:-$(security find-identity -v -p codesigning | sed -n 's/.*"\(Developer ID Application: .*\)"/\1/p' | head -1)}"
SIGN=(--force --sign "${IDENTITY:--}")
if [[ "${PILCROW_RELEASE:-0}" == "1" ]]; then SIGN+=(--options runtime --timestamp); else SIGN+=(--timestamp=none); fi
codesign "${SIGN[@]}" "$APP" >/dev/null

if [[ -n "${PILCROW_APP:-}" ]]; then
  echo "Built: $APP"
  exit 0
fi

# Tell Launch Services about the document types right away.
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP" >/dev/null 2>&1 || true

if [[ "${PILCROW_BUILD_ONLY:-0}" == "1" ]]; then
  echo "Built: $APP"
else
  open "$APP"
  echo "Built and launched: $APP"
fi
