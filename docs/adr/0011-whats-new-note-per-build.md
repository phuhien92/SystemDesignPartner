# 0011. Announce each build's changes in a What's new note, recorded in userData

Date: 2026-12-04

## Status

Accepted

## Context

The app has no version a person can see, no tags or releases, and no way to tell someone that a build changed. People install it from `main` with `pnpm run install:mac`, so every build of `main` is the only kind of version there is. Commit titles name internal work and cannot carry highlights or pictures, so they make poor release text.

## Decision

- **A build is a version.** `vite.config.ts` stamps each build with `package.json`'s version (unchanged at 1.0.0), the short commit and the build day. The note says "the Dec 4 build". No release process and no network call.
- **Notes live in the repository.** Each pull request adds `release-notes/changes/YYYY-MM-DD-slug.json`, a note or an exclusion with a reason, and CI refuses one with neither (Dependabot exempt). Vite's glob import packs the notes and their pictures into the build. `docs/release-notes.md` has the format.
- **A record in userData.** `userData/whats-new.json`, schema 1: the ids of notes already shown, the build that last wrote it, and the note last shown so Help and Settings can open it again. It is reached only through the `whatsNewAPI` bridge (`claim`, `last`, and a listener for Help, What's New). The main process decides, writes the record beside the old one and renames it into place.
- **Delivery rules.** No record and no saved canvases is a first install: nothing shows and every note is recorded. No record but saved canvases: every note shows once, from "an earlier build". Otherwise only unseen notes show, and their ids are saved in the same write, so a note is never shown twice, including when the app is quit before Got it; the note stays on the dashboard for that session and is readable again from Help and Settings. A build older than the record has no unseen ids and shows nothing. An unreadable record shows nothing and is not touched.
- **Only installed builds record.** Builds run from source (`pnpm run dev`) record nothing unless `SDP_WHATS_NEW=1` is set, so developing does not use up a note before an installed build can show it.
- **A menu bar.** The app had none of its own. It now sets one from Electron's standard roles plus Help, What's New in SystemDesignPartner. Dev Tools, zoom and full screen stay where Electron's default menu put them.

Deferred: numbered releases and an unsigned installer, an "update available" notice, a star ask, translations, and notes for changes before Dec 2, 2026.

## Consequences

- Every pull request now carries a small note or exclusion, and the contributor writes it for a person, not for the log.
- `whats-new.json` is a new file under userData. Older builds ignore it, so downgrading cannot lose or show anything. Its schema is 1 and a record of another schema is treated as unreadable and left alone.
- Quitting before Got it means the note is not offered again on its own; Help and Settings still open it.
- The picture rules (PNG, at most 1600 px wide and 300 KB, wider than tall) keep the packed build small.
