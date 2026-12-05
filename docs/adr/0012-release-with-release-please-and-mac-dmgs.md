# 0012. Release with release-please and attach Mac DMGs to each GitHub Release

Date: 2026-12-04

## Status

Accepted

## Context

The app had no tags or releases, so the only way to install it was to clone the repository and run it with pnpm. `package.json` said 1.0.0, but that version was never tagged. We want a download for people who do not use pnpm, with a version history, and a stable link to the newest installer.

## Decision

- **Versioning by release pull request.** `.github/workflows/release.yml` runs `googleapis/release-please-action`, pinned by commit, on every push to main (`release-please-config.json`, `.release-please-manifest.json`, release type `node`). It keeps one release pull request open that bumps `package.json`, writes `CHANGELOG.md` and updates the README's `x-release-please-version` line. Merging that pull request is the release. Notes are the `feat` and `fix` commit subjects; this is why commit subjects follow Conventional Commits.
- **First release is v1.0.0.** The manifest starts at 0.0.0 and the config sets `initial-version: 1.0.0`, which applies only while nothing has been released. The first release pull request proposes 1.0.0, the tag has no component (`v1.0.0`), and later releases follow the commits as usual. A manifest at 1.0.0 would be read as an earlier release and propose 1.0.1 or 1.1.0.
- **Build and release in one workflow.** A release created with the workflow token starts no other workflow, so a separate build triggered by the release would never run. release-please creates the release as a draft (`draft: true`) and `force-tag-creation: true` makes it tag at once, since GitHub otherwise tags a draft only when it is published and release-please would lose track of the previous release. So the latest-release links keep pointing at the last complete release. The same workflow then runs typecheck and tests, and two `macos-15` jobs with a read-only token build `SystemDesignPartner-arm64.dmg` and `SystemDesignPartner-x64.dmg` as workflow artifacts. Only a final job holds write access: it attaches both files to the draft and then publishes it, so a failed build or upload leaves a draft and no broken download. The builds and the draft use the commit and release ID release-please reports, and the publisher checks the tag points at that commit. A recovered older release is published without taking the latest links from a newer one. If a job after release-please fails, use "Re-run failed jobs", not a full re-run: release-please removes its pending label when it creates the draft, so a full re-run finds nothing to release and skips every job. A release already published with both installers counts as done. If the publisher cannot tell which release is latest, it leaves the draft, with both installers attached, for a retry. A push to a `tmp/` branch, or a `workflow_dispatch` run, builds the same two artifacts and releases nothing: the tmp/ push proves the build before this file reaches the default branch, where a manual dispatch first becomes possible.
- **Stable names.** The DMG name leaves out the version (`${productName}-${arch}.${ext}`), so `releases/latest/download/SystemDesignPartner-arm64.dmg` always points at the newest installer.
- **Smaller package.** `files` excludes `node_modules`. The main process and preload import only Electron and Node built-ins and the renderer is bundled by Vite, so the DMG drops from about 176 MB to about 100 MB.
- **Microphone text.** `mac.extendInfo.NSMicrophoneUsageDescription` names Speak and recording, in place of Electron's generic text.
- **Unsigned, but ad-hoc sealed in releases.** The installers are not signed with a certificate or notarized, so a first open needs Open Anyway in System Settings. The release build passes `-c.mac.identity=-` (ad hoc) and `-c.mac.hardenedRuntime=false` to electron-builder; `package.json` keeps `identity: null`, because with a named identity electron-builder searches the Keychain for matching certificates and local builds must not. With `identity: null`, an Apple silicon build keeps only the linker's signature on the main program, the app's seal is missing, and macOS says the app is damaged and offers only Move to Trash. With an ad-hoc seal it says Apple could not verify the app, which is the path the README documents. The hardened runtime stays off because it would block the microphone without an entitlement. Local installs are not downloaded, so they never meet this prompt. Signing for real is deferred.

Deferred: signing and notarization, an in-app update check, Linux and Windows installers, and a user-facing release note.

Prerequisite: the repository setting "Allow GitHub Actions to create and approve pull requests" must be on, or release-please cannot open the release pull request. It is repository-wide, so any workflow that asks for `pull-requests: write` can then create or approve pull requests; review new workflows with that in mind. A pull request opened with the workflow token gets no CI run, or one that waits for approval, so the release pull request is checked by its content (generated files) and by the release job, which runs typecheck and tests before building. If CI does run on it, the release-note check skips it as it skips Dependabot, because the generated pull request adds no file under `release-notes/changes/`.

## Recovery

If release-please fails after it creates the draft release, its outputs are lost and no job builds the installers. The draft and its tag exist; do not make a new tag or release.

1. Start the workflow from the tag: `gh workflow run release.yml --ref vX.Y.Z`. GitHub's Run workflow menu offers branches only, so use the command.
2. Wait for the run to succeed, then check that its head is the tag's commit: `gh run view <run-id> --json headSha --jq .headSha` must equal `gh api repos/{owner}/{repo}/commits/vX.Y.Z --jq .sha`. Do not upload from a run whose head differs.
3. Download its two artifacts, then `gh release upload vX.Y.Z SystemDesignPartner-arm64.dmg SystemDesignPartner-x64.dmg` and `gh release edit vX.Y.Z --draft=false`, adding `--latest=false` if a newer release is already the latest.

## Consequences

- A release is one merge, and the version and changelog are never edited by hand.
- Each release builds two DMGs of about 100 MB on a free runner; macOS runner minutes are free for a public repository.
- Both architectures are built on an Apple silicon runner; the x64 build is not launched on Intel hardware before release.
- The workflow can write tags, releases and pull requests, which is why release-please is pinned by commit.
