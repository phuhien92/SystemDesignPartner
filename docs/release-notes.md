# Release notes

Each build tells people what changed. The first time someone opens a build with notes they have not seen, a What's new note appears at the top of the practice dashboard until they press Got it. They can read it again from Help, What's New in SystemDesignPartner, or from Settings, Version.

A build is a version: it is named by the day it was built, such as "the Dec 4 build", and carries its commit. Published releases (`docs/adr/0012-release-with-release-please-and-mac-dmgs.md`) do carry a version and a tag, but this note still names a build by its day.

## What a pull request adds

Every pull request adds one file under `release-notes/changes/`, named `YYYY-MM-DD-short-slug.json` with the day the change lands. It holds a note, or an exclusion with the reason nobody would notice. CI refuses a pull request that adds neither. Dependabot pull requests and the release pull request that release-please opens (author github-actions[bot]) are exempt.

```json
{
  "date": "2026-12-04",
  "entries": [
    {
      "id": "tutor-minimize",
      "kind": "feature",
      "title": "Minimize the Tutor to a bar and bring it back",
      "body": "The feedback page gets its full width back. Your conversation stays.",
      "area": "Tutor",
      "highlight": 2,
      "pictures": { "light": "tutor-minimized-light.png", "dark": "tutor-minimized-dark.png" }
    }
  ],
  "exclusions": []
}
```

An exclusion replaces the entries: `"entries": [], "exclusions": [{ "reason": "Only changes how tests run." }]`.

## Writing an entry

- `title` says what a person gains, in one sentence-case line. Write for someone who has never read a commit.
- `body` is optional and at most 300 characters.
- `kind` is `feature`, `improvement`, `fix` or `removal`.
- `area` is one of: Practice dashboard, Interview, Board, Feedback and replay, Tutor, Settings and appearance, Other changes. A note lists changes in that order.
- `id` is lowercase letters, digits and hyphens, and unique across all files.
- A note is for a person to read, so leave out file names, version numbers and internal vocabulary.

## Highlights and pictures

An entry may carry `highlight` 1, 2 or 3: the author's ranking. The note shows the best three of the notes it covers, numbered. Everything else sits behind "All N changes", grouped by area.

A highlight may have `pictures`: a light and a dark PNG in `release-notes/images/`, both or neither. The note shows the dark picture in the dark theme. A rank 1 highlight must have them. Each picture is at most 1600 px wide, 300 KB, and wider than tall. Take them from the real app in a throwaway profile, not from a mock.

## What CI checks

`pnpm exec vite-node scripts/release-notes.ts validate` checks every file, its pictures, and that every picture is used. It runs inside `pnpm test`. On pull requests, `scripts/release-notes.ts change --base origin/main` also checks that the pull request added a file, so editing an old note does not count.

## When a note shows

The record is `userData/whats-new.json` (schema 1). See `docs/adr/0011-whats-new-note-per-build.md`.

- No record and no saved canvases: a first install. Nothing shows, and every note is recorded as seen.
- No record but saved canvases: the notes show once, under "From an earlier build".
- Otherwise only notes never shown appear, and their ids are saved in the same write.
- The note stays until Got it. A build older than the record shows nothing. An unreadable record shows nothing and is left as it is.
- `pnpm run dev` records nothing. Set `SDP_WHATS_NEW=1` to try the note from source; use a throwaway `--user-data-dir`.
