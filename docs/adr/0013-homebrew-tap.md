# 0013. Publish a Homebrew cask alongside Mac releases

Date: 2026-12-05

## Status

Accepted

## Context

A Mac user may prefer Homebrew to downloading the installer. Both Apple silicon and Intel installers are published as release assets, and Homebrew needs a version and a checksum for each.

## Decision

Maintain a versioned cask in a public tap. After a release publishes both installers, a reusable workflow downloads them, calculates their checksums, checks the cask and publishes it using a tap-scoped write deploy key. The workflow also accepts a release tag when run by hand. Homebrew installations retain quarantine and require Open Anyway because the app is not notarized. The cask's zap removes saved interviews and settings.

Deferred: notarization, an official Homebrew cask, and an in-app updater.

## Consequences

Homebrew users can install and upgrade using Homebrew. The tap depends on the release workflow and its deploy key, and a failed publishing job needs a manual rerun for the release tag. The first open after installation or upgrade requires macOS approval.
