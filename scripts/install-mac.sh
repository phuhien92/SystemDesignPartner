#!/bin/sh
# Usage: install-mac.sh <packed SystemDesignPartner.app> <applications folder>
# The new bundle is copied beside the installed ones first, so a failed copy leaves them untouched;
# the legacy SystemDesign.ai.app is removed only once the replacement is in place.
set -eu

src=$1
dest=$2
staging="$dest/.SystemDesignPartner.app.installing"

rm -rf "$staging"
cp -R "$src" "$staging"
rm -rf "$dest/SystemDesignPartner.app"
mv "$staging" "$dest/SystemDesignPartner.app"
rm -rf "$dest/SystemDesign.ai.app"
