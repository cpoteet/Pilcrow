#!/bin/zsh
# Builds, signs and notarizes a release, and writes Pilcrow-<version>.zip.
#
#   ./release.sh [folder]      where to put the zip (default: release/)
#
# Needs a Developer ID certificate in the keychain and a notarytool login stored
# as a keychain profile. Neither is created here.
set -euo pipefail

ROOT="${0:A:h}"
OUT="${1:-$ROOT/release}"
IDENTITY="${PILCROW_SIGNING_IDENTITY:-Developer ID Application: CHRISTOPHER LEE POTEET (NRCW9A2622)}"
PROFILE="${PILCROW_NOTARY_PROFILE:-quill-notary}"
WORK="$(mktemp -d -t pilcrow-release)"
APP="$WORK/Pilcrow.app"
VERSION="$(plutil -extract CFBundleShortVersionString raw "$ROOT/Resources/Info.plist")"
fail() { echo "✗ $1"; exit 1; }

[[ "$VERSION" == "$(plutil -extract CFBundleVersion raw "$ROOT/Resources/Info.plist")" ]] || fail "Info.plist has two different versions."
[[ -z "$(git -C "$ROOT" status --porcelain)" ]] || fail "There are uncommitted changes. A release is built from a commit."
! git -C "$ROOT" rev-parse -q --verify "refs/tags/v$VERSION" >/dev/null || fail "v$VERSION is already released."
xcrun notarytool history --keychain-profile "$PROFILE" >/dev/null 2>&1 || fail "No notarytool login named $PROFILE in the keychain."

echo "▶ Pilcrow $VERSION, from $(git -C "$ROOT" rev-parse --short HEAD)"
"$ROOT/test.sh"
# Built aside, so a copy in dist/ can stay open.
PILCROW_APP="$APP" PILCROW_RELEASE=1 PILCROW_SIGNING_IDENTITY="$IDENTITY" "$ROOT/build.sh"

echo "▶ Checking the signature…"
codesign --verify --deep --strict "$APP"
SIGNATURE="$(codesign -dvv "$APP" 2>&1)"
[[ "$SIGNATURE" == *"flags=0x10000(runtime)"* ]] || fail "The hardened runtime is off."
[[ "$(lipo -archs "$APP/Contents/MacOS/Pilcrow" | tr ' ' '\n' | sort | xargs)" == "arm64 x86_64" ]] || fail "The app isn't built for both kinds of Mac."

echo "▶ Sending it to Apple and waiting…"
ditto -c -k --keepParent "$APP" "$WORK/submit.zip"
xcrun notarytool submit "$WORK/submit.zip" --keychain-profile "$PROFILE" --wait --output-format json > "$WORK/result.json"
ID="$(plutil -extract id raw "$WORK/result.json")"
STATUS="$(plutil -extract status raw "$WORK/result.json")"
echo "  Submission $ID: $STATUS"
if [[ "$STATUS" != "Accepted" ]]; then
  xcrun notarytool log "$ID" --keychain-profile "$PROFILE"
  fail "Apple didn't accept it."
fi
xcrun stapler staple "$APP"
xcrun stapler validate "$APP"

echo "▶ Packing…"
ZIP="$OUT/Pilcrow-$VERSION.zip"
mkdir -p "$OUT"
ditto -c -k --keepParent --norsrc --noextattr --noqtn "$APP" "$WORK/Pilcrow.zip"

# As someone who downloads it would get it.
mkdir "$WORK/unpacked"
ditto -x -k "$WORK/Pilcrow.zip" "$WORK/unpacked"
xcrun stapler validate "$WORK/unpacked/Pilcrow.app"
spctl --assess --type execute -vv "$WORK/unpacked/Pilcrow.app" 2>&1 | tee "$WORK/spctl.txt"
grep -q "source=Notarized Developer ID" "$WORK/spctl.txt" || fail "Gatekeeper doesn't see a notarized app."
mv -f "$WORK/Pilcrow.zip" "$ZIP"
echo "✓ $ZIP"
shasum -a 256 "$ZIP"
