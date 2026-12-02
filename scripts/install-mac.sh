#!/bin/sh
# Usage: install-mac.sh <packed SystemDesignPartner.app> <applications folder>
# The new bundle is copied beside the installed ones first, so a failed copy leaves them untouched.
# The current app is set aside, not deleted, until the new one is in place, and put back if that move
# fails; the legacy SystemDesign.ai.app is removed only after the replacement is installed.
set -eu

src=$1
dest=$2
current="$dest/SystemDesignPartner.app"

work=$(mktemp -d "$dest/.SystemDesignPartner.install.XXXXXX")
trap 'rm -rf "$work"' EXIT

cp -R "$src" "$work/new.app"
if [ -e "$current" ]; then
  mv "$current" "$work/old.app"
fi
if ! mv "$work/new.app" "$current"; then
  if [ -e "$work/old.app" ]; then
    mv "$work/old.app" "$current"
  fi
  exit 1
fi
rm -rf "$dest/SystemDesign.ai.app"
