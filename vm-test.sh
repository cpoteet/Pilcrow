#!/bin/zsh
# Builds dist/Pilcrow.app, copies it into a VMPal macOS VM and opens it there.
#
#   ./vm-test.sh               quit Pilcrow in the VM, build, copy, open it there
#   PILCROW_VM=<name or ID>    another VM than the one called macOS
#   PILCROW_FRESH=1            open it with no saved state, as on a first launch
#   PILCROW_DEBUG=1            as build.sh
#
# The VM needs agent control on. ⌘Q is refused while another client holds its input.
# vmpal_tree reads Pilcrow on macOS 27 via System & App Protection Override › VMPal Tools › Pilcrow: Always.
set -euo pipefail

ROOT="${0:A:h}"
VM="${PILCROW_VM:-macOS}"

if (( $+commands[vmpal] )); then
  vmpal() { command vmpal "$@"; }
else
  vmpal() { /Applications/VMPal.app/Contents/Helpers/VMPalMachine.app/Contents/MacOS/VMPalMachine --cli "$@"; }
fi
in_vm() { vmpal exec "$VM" -- /bin/zsh -c "$1"; }

vmpal start "$VM" --wait >/dev/null

if in_vm "pgrep -qx Pilcrow"; then
  echo "Closing Pilcrow in $VM…"
  in_vm "open -b com.siolon.pilcrow"
  vmpal ui "$VM" key cmd+q --observe none >/dev/null || echo "  ⌘Q wasn't sent; ending it instead."
  in_vm "for _ in {1..50}; do pgrep -qx Pilcrow || exit 0; sleep 0.1; done; pkill -x Pilcrow; sleep 0.5"
fi

PILCROW_APP= PILCROW_BUILD_ONLY=1 "$ROOT/build.sh"

# A shared folder would show the app half-built if the VM looked during the build.
in_vm "rm -rf ~/Applications/Pilcrow.app && mkdir -p ~/Applications"
vmpal cp "$ROOT/dist/Pilcrow.app" "${VM}:Applications/" >/dev/null

if [[ "${PILCROW_FRESH:-0}" == "1" ]]; then
  in_vm "open --env CFFIXED_USER_HOME=\$(mktemp -d) ~/Applications/Pilcrow.app"
else
  in_vm "open ~/Applications/Pilcrow.app"
fi
echo "Opened in $VM: ~/Applications/Pilcrow.app"
