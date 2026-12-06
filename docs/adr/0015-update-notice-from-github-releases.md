# 0015. Show an update notice from GitHub's latest release

Date: 2026-12-05

## Status

Accepted

## Context

Releases are published on GitHub with a stable disk image per chip (`docs/adr/0012-release-with-release-please-and-mac-dmgs.md`), and the app has no way to tell someone a newer one exists. `docs/adr/0011-whats-new-note-per-build.md` and 0012 deferred an in-app check. People install the app two ways: from a downloaded disk image, or with Homebrew.

## Decision

- **One read of GitHub's public API.** `electron/updates.ts` asks `releases/latest` of this repository from the main process with `net.fetch`, a 15 second timeout and no token. `releases/latest` lists published releases only, so a draft is never offered. It asks 10 seconds after launch, every 4 hours while the app is open, and when Check for updates is pressed; a press during a running read joins it.
- **Offer only what can be installed.** A release is offered when its tag is a plain `x.y.z` newer than `app.getVersion()` (a numeric compare, never a downgrade) and it lists the disk image for this Mac. An Intel build running under Rosetta on Apple silicon is offered the arm64 image. The links are built from the validated tag, not taken from the answer, so they stay on this repository.
- **Memory only.** The status lives in the main process and is sent to the window on every change. Nothing is written to `userData`, so no storage format changes.
- **Installed copies only.** A copy run from source checks only with `SDP_UPDATES=1`, as What's new records only with `SDP_WHATS_NEW=1`.
- **The step depends on how the copy was installed.** A copy is a Homebrew copy when Homebrew keeps a Caskroom record for `systemdesignpartner` (under `/opt/homebrew` or `/usr/local`) and the running app is `SystemDesignPartner.app` in `/Applications` or `~/Applications`. It is shown `brew update && brew upgrade --cask phuhien92/tap/systemdesignpartner` with Copy command. Every other copy, including one made by `pnpm run install:mac`, is shown a Download link to its disk image that opens in the browser, so macOS keeps checking the new copy as 0012 describes.
- **Where it shows.** An Update button (Lucide Download icon and the word) beside Settings, only while a newer version is offered, opens a popover with the version linked to its release page, when it checked, the installed version and the step. Settings' Version row shows the same lines and Check for updates.

Deferred: installing inside the app, which needs a signed build; update channels; Linux and Windows; an off switch; a menu item; notifications. A real `brew upgrade` needs the tap to carry the release's cask.

## Consequences

- A GitHub outage or a rate limit shows "Updates could not be checked", and an offer found earlier stays.
- The Homebrew test is a guess from files on disk. A wrong guess only shows the other step.
- The cask name is a second place that must match the tap.
