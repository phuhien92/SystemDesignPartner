# 0012. Release with release-please and attach Mac DMGs to each GitHub Release

Date: 2026-12-04

## Status

Accepted

## Context

The app had no tags or releases, so the only way to install it was to clone the repository and run it with pnpm. `package.json` said 1.0.0, but that version was never tagged. We want a download for people who do not use pnpm, with a version history, and a stable link to the newest installer.

## Decision

- **Versioning by release pull request.** `.github/workflows/release.yml` runs `googleapis/release-please-action`, pinned by commit, on every push to main (`release-please-config.json`, `.release-please-manifest.json`, release type `node`). It keeps one release pull request open that bumps `package.json`, writes `CHANGELOG.md` and updates the README's `x-release-please-version` line. Merging that pull request is the release. Notes are the `feat` and `fix` commit subjects; this is why commit subjects follow Conventional Commits.
- **First release is v1.0.0.** The manifest starts at 0.0.0 and the config sets `release-as: 1.0.0`, so the first release pull request proposes 1.0.0 and the tag has no component, `v1.0.0`.
- **Build and release in one workflow.** A release created with the workflow token starts no other workflow, so a separate build triggered by the release would never run. After release-please reports a release, the same workflow runs typecheck and tests on the tagged commit, then two `macos-15` jobs build `SystemDesignPartner-arm64.dmg` and `SystemDesignPartner-x64.dmg` and attach them with `gh release upload`. A `workflow_dispatch` run builds both DMGs as workflow artifacts and releases nothing, to prove the build from a branch.
- **Stable names.** The DMG name leaves out the version (`${productName}-${arch}.${ext}`), so `releases/latest/download/SystemDesignPartner-arm64.dmg` always points at the newest installer.
- **Smaller package.** `files` excludes `node_modules`. The main process and preload import only Electron and Node built-ins and the renderer is bundled by Vite, so the DMG drops from about 176 MB to about 100 MB.
- **Microphone text.** `mac.extendInfo.NSMicrophoneUsageDescription` names Speak and recording, in place of Electron's generic text.
- **Unsigned.** The installers are not signed or notarized, so a first open needs Open Anyway in System Settings. Local builds stay unsigned.

Deferred: signing and notarization, an in-app update check, Linux and Windows installers, and a user-facing release note. The release pull request opened with the workflow token starts no CI run; its content is generated files, and the release job runs typecheck and tests before building. After v1.0.0 is published, remove `release-as` from `release-please-config.json`, or later releases would keep proposing 1.0.0.

## Consequences

- A release is one merge, and the version and changelog are never edited by hand.
- Each release builds two DMGs of about 100 MB on a free runner; macOS runner minutes are free for a public repository.
- Both architectures are built on an Apple silicon runner; the x64 build is not launched on Intel hardware before release.
- The workflow can write tags, releases and pull requests, which is why release-please is pinned by commit.
