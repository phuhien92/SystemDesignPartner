# 0002. Store canvases and recordings as JSON files under userData

Date: 2026-12-03 (recorded after the fact; the choice dates from the initial commit, 2026-07-18)

## Status

Accepted

## Context

The app is single-user and offline-first. Canvases are Excalidraw scenes, which are already JSON, and recordings are an event timeline plus a WebM audio file.

## Decision

The main process owns all file I/O (`electron/main.ts`). Data lives in `app.getPath("userData")/canvases/`: an `index.json`, a folder per canvas with its `.excalidraw` file, and a `recordings/` folder holding `{sessionId}.json`, `{sessionId}.webm` and `{sessionId}.judge.json`. Settings are `userData/settings.json`. No database.

Deferred: search across recordings, and any migration story beyond the `schemaVersion` field.

## Consequences

- Files are easy to inspect, back up and delete by hand.
- No queries or transactions: listing reads the index, and a crash mid-write can leave a partial file.
- A storage format change needs a new record and a `schemaVersion` bump.
