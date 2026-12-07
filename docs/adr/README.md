# Architecture decision records

One file per decision that would be expensive to reverse or confusing to rediscover. Adapted from the Nygard format plannotator uses (`adr/decisions/`), with two changes: an index here, and a test (`tests/adr/adr.test.ts`) that keeps numbers unique and the index complete.

## When to write one

Write a record in the same change when you:

- add a runtime dependency or an AI provider route
- change an IPC channel's contract or a storage format under `userData`
- bump the recording `schemaVersion`
- make a choice the design system or `AGENTS.md` would otherwise have to explain

Bug fixes, refactors and copy changes don't need one.

## How

1. Copy `template.md` to `NNNN-short-slug.md`, the next free number, four digits.
2. Fill it in. Keep "Deferred" honest: what you chose not to decide yet.
3. Add a row to the index below.
4. Never rewrite an accepted record. To change course, write a new one and set the old one's status to `Superseded by NNNN`.

Status is one of `Proposed`, `Accepted`, `Superseded by NNNN`, `Rejected`.

## Index

| # | Decision | Status |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-json-files-under-userdata.md) | Store canvases and recordings as JSON files under userData | Accepted |
| [0003](0003-chatgpt-plan-without-fallback.md) | Typed chat on a ChatGPT plan never falls back to OpenRouter | Accepted |
| [0004](0004-glass-face-logo-rendered-by-electron.md) | Glass face logo, app icon rendered by Electron | Accepted |
| [0005](0005-keen-design-system-stylesheet.md) | Use Keen's stylesheet, themed in ink, for the practice dashboard | Accepted |
| [0006](0006-tutor-on-openrouter-in-memory.md) | The tutor answers on the OpenRouter key and keeps conversations in memory | Accepted |
| [0007](0007-checklist-scoring-with-voted-runs.md) | Score interviews with a voted yes/no checklist, not a model's free scores | Accepted |
| [0008](0008-interview-drafts-saved-while-running.md) | Save a running interview as a draft and offer to resume it | Accepted |
| [0009](0009-tutor-on-keens-chat.md) | The tutor runs on Keen's Chat component | Accepted |
| [0010](0010-interviewer-chat-on-keens-chat.md) | The interviewer chat's typed mode runs on Keen's Chat component | Accepted |
| [0011](0011-whats-new-note-per-build.md) | Announce each build's changes in a What's new note, recorded in userData | Accepted |
| [0012](0012-release-with-release-please-and-mac-dmgs.md) | Release with release-please and attach Mac DMGs to each GitHub Release | Accepted |
| [0013](0013-homebrew-tap.md) | Publish a Homebrew cask alongside Mac releases | Accepted |
| [0014](0014-explainer-clip-made-with-remotion.md) | Make the download page explainer clip with Remotion, kept in video/explainer | Accepted |
| [0015](0015-update-notice-from-github-releases.md) | Show an update notice from GitHub's latest release | Accepted |
| [0016](0016-size-uses-page-zoom.md) | Size uses Electron's page zoom | Accepted |
