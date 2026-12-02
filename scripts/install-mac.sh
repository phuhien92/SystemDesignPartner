#!/bin/sh
# Usage: install-mac.sh <packed SystemDesignPartner.app> <applications folder>
# The new bundle is copied beside the installed ones first, so a failed copy leaves them untouched.
# The current app is set aside, not deleted, until the new one is in place, and put back if that move
# fails. If putting it back fails too, the set-aside copy is kept and its location printed. The legacy SystemDesign.ai.app is removed only after the replacement is installed.
set -eu

src=$1
dest=$2
current="$dest/SystemDesignPartner.app"

work=$(mktemp -d "$dest/.SystemDesignPartner.install.XXXXXX")
keep=0
trap 'if [ "$keep" = 0 ]; then rm -rf "$work"; fi' EXIT

cp -R "$src" "$work/new.app"
if [ -e "$current" ]; then
  mv "$current" "$work/old.app"
fi
if ! mv "$work/new.app" "$current"; then
  if [ -e "$work/old.app" ]; then
    if ! mv "$work/old.app" "$current"; then
      keep=1
      echo "install failed and the previous app could not be restored; it is kept at $work/old.app" >&2
    fi
  fi
  exit 1
fi
rm -rf "$dest/SystemDesign.ai.app"
