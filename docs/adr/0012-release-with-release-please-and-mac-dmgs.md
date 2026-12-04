# 0012. Release with release-please and attach Mac DMGs to each GitHub Release

Date: 2026-12-04

## Status

Accepted

## Context

The app had no tags or releases, so the only way to install it was to clone the repository and run it with pnpm. `package.json` said 1.0.0, but that version was never tagged. We want a download for people who do not use pnpm, with a version history, and a stable link to the newest installer.

## Decision

- **Versioning by release pull request.** `.github/workflows/release.yml` runs `googleapis/release-please-action`, pinned by commit, on every push to main (`release-please-config.json`, `.release-please-manifest.json`, release type `node`). It keeps one release pull request open that bumps `package.json`, writes `CHANGELOG.md` and updates the README's `x-release-please-version` line. Merging that pull request is the release. Notes are the `feat` and `fix` commit subjects; this is why commit subjects follow Conventional Commits.
- **First release is v1.0.0.** The manifest starts at 0.0.0 and the config sets `release-as: 1.0.0`, so the first release pull request proposes 1.0.0 and the tag has no component, `v1.0.0`.
- **Build and release in one workflow.** A release created with the workflow token starts no other workflow, so a separate build triggered by the release would never run. release-please creates the release as a draft (`draft: true`), so the latest-release links keep pointing at the last complete release. The same workflow then runs typecheck and tests, and two `macos-15` jobs with a read-only token build `SystemDesignPartner-arm64.dmg` and `SystemDesignPartner-x64.dmg` as workflow artifacts. Only a final job holds write access: it attaches both files to the draft and then publishes it, so a failed build or upload leaves a draft and no broken download. Re-running the failed run retries. A `workflow_dispatch` run builds the same two artifacts and releases nothing; GitHub offers it only once the workflow is on the default branch.
- **Stable names.** The DMG name leaves out the version (`${productName}-${arch}.${ext}`), so `releases/latest/download/SystemDesignPartner-arm64.dmg` always points at the newest installer.
- **Smaller package.** `files` excludes `node_modules`. The main process and preload import only Electron and Node built-ins and the renderer is bundled by Vite, so the DMG drops from about 176 MB to about 100 MB.
- **Microphone text.** `mac.extendInfo.NSMicrophoneUsageDescription` names Speak and recording, in place of Electron's generic text.
- **Unsigned.** The installers are not signed or notarized, so a first open needs Open Anyway in System Settings. Local builds stay unsigned.

Deferred: signing and notarization, an in-app update check, Linux and Windows installers, and a user-facing release note. After v1.0.0 is published, remove `release-as` from `release-please-config.json`, or later releases would keep proposing 1.0.0.

Prerequisite: the repository setting "Allow GitHub Actions to create and approve pull requests" must be on, or release-please cannot open the release pull request. A pull request opened with the workflow token gets no CI run, or one that waits for approval, so the release pull request is checked by its content (generated files) and by the release job, which runs typecheck and tests before building.

## Consequences

- A release is one merge, and the version and changelog are never edited by hand.
- Each release builds two DMGs of about 100 MB on a free runner; macOS runner minutes are free for a public repository.
- Both architectures are built on an Apple silicon runner; the x64 build is not launched on Intel hardware before release.
- The workflow can write tags, releases and pull requests, which is why release-please is pinned by commit.
