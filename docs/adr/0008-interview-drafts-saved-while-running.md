# 0008. Save a running interview as a draft and offer to resume it

Date: 2026-12-02

## Status

Accepted

## Context

An interview was written to disk only when the candidate pressed End: the board events, the chat, the Speak captions and the recorded audio all lived in memory until then. Closing the window, quitting the app or a crash during a practice lost all of it, and the next open showed "No interviews yet". Only the board itself survived, because it has its own autosave. A practice can run for 40 minutes, so this was the costliest failure the app had.

## Decision

- **A draft beside the recordings.** While an interview runs, the renderer writes `recordings/{sessionId}.draft` every two seconds, and also tries when the window is hidden or closing, but that write does not reliably land: a close, quit or force quit keeps the last two-second save. It holds the interview's setup, the raw board events, the typed turns, the Speak captions, the session clock and any audio gaps. Recorded audio is appended to `{sessionId}.draft-audio` as it arrives, before the draft that refers to it is written. The draft is written to a temporary file and renamed, so a crash leaves the last complete draft.
- **Never a `.json` name.** Every reader of saved recordings (the dashboard list, the per-canvas list, an older build of the app) takes only `.json` files, so a draft is invisible to them and cannot be mistaken for a saved interview. A saved interview is never written by the draft code, and a draft is never written for an interview whose `{sessionId}.json` exists.
- **Resume from the dashboard.** The dashboard lists drafts under Interrupted, each with Resume, Get feedback and Discard (asked twice). Get feedback restores the draft with the microphone closed and runs what End runs: it saves the interview, discards the draft and writes feedback, for someone who does not want to carry on. Resume reopens the canvas, puts the chat and captions back, and continues the recorder on the same session clock: the time the app was closed counts for nothing. A Speak interview resumes with its captions but does not reopen the live connection, since that starts a paid session and needs the candidate's consent again.
- **Audio.** Audio recorded before the interruption is kept; the microphone starts a new recording on resume, and at End the recordings are joined into one WebM stream by moving the later recordings' cluster times past the earlier ones (`src/shared/lib/audio/joinWebm.ts`). Recordings simply placed back to back decode to the full length but a player stops at the first join, which was checked in Chromium; the joined file was checked there to decode to the summed length and to play on past the join. If a recording is not one the joiner can read, the pieces are kept back to back. The span between the last saved audio and the resume is recorded as an audio gap, so audio time still maps to session time; when nothing was recorded before the interruption, the gap runs from the start to the resume point, so the new audio is not taken for the start of the interview.
- **End removes the draft.** As soon as the interview and its audio are written (before transcription, which can take minutes), its draft files are removed and further draft writes for it are refused. If the audio file could not be written, the draft's audio is the only copy and stays. Deleting a saved interview removes any draft with its id too.
- **Schema 1.5.** The recording gains an optional `resumes` list, one entry per resume (`atMs` on the session clock, `resumedAt`). Nothing reads it yet. Files at 1.4 and older are read as before: no reader checks the version, and no field was removed or renamed. The draft has its own `draftVersion` (1); a draft of another version is counted as unreadable and left alone.
- **Ids are file names.** The main process accepts only plain ids (letters, digits, `_`, `-`) for drafts.

Deferred: recovering the audio of an interview whose recording was written but whose audio file was not (the draft keeps it, with no screen to restore it); resuming a Speak session's live connection; showing `resumes` in the replay; drafts for plain (non-interview) recordings.

## Consequences

- A close, quit or force quit loses at most the last two seconds of chat and board events, plus the last board autosave delay (half a second) for the drawing itself, instead of the whole interview.
- The renderer writes the whole draft every two seconds while an interview runs, so a long interview with a snapshot on every board event rewrites a file of the same size as its final recording. This is fine for one interview at a time; watch it if recordings grow.
- Drafts that are never resumed or discarded stay on disk, with their audio. They are small next to the audio they hold.
- Old builds ignore drafts, so downgrading cannot lose or show them.
