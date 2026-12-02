#!/bin/sh
# Usage: install-mac.sh <packed SystemDesignPartner.app> <applications folder>
# The new bundle is copied beside the installed ones first, so a failed copy leaves them untouched.
# The current app is set aside, not deleted, and put back if the new one cannot be moved in. The set-aside
# copy is deleted only after the replacement is installed: on any other exit, including an interruption or a
# failed restore, it is kept and its location printed. The legacy SystemDesign.ai.app is removed last.
set -eu

src=$1
dest=$2
current="$dest/SystemDesignPartner.app"

work=$(mktemp -d "$dest/.SystemDesignPartner.install.XXXXXX")
cleanup() {
  if [ -e "$work/old.app" ]; then
    echo "install did not finish; the previous app is kept at $work/old.app" >&2
  else
    rm -rf "$work"
  fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

cp -R "$src" "$work/new.app"
if [ -e "$current" ]; then
  mv "$current" "$work/old.app"
fi
if ! mv "$work/new.app" "$current"; then
  if [ -e "$work/old.app" ]; then
    mv "$work/old.app" "$current" || true
  fi
  exit 1
fi
rm -rf "$work/old.app"
rm -rf "$dest/SystemDesign.ai.app"
