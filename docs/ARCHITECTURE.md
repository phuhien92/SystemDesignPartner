# SystemDesignPartner architecture

SystemDesignPartner is a single-user Electron desktop application for practising system design interviews. It combines an Excalidraw board, interview chat and voice, session recording, feedback, replay, and a tutor. There is no application server: the renderer runs the interface and coordinates the interview, while Electron's main process owns local file access and privileged integrations.

## Process boundary

The renderer is the React application (`src/`). Electron creates its window in `electron/main.ts`; `electron/preload.ts` exposes narrow APIs with `contextBridge`, and each API invokes named IPC handlers registered by the main process. The renderer does not access Node filesystem APIs directly. The main process validates and handles storage, settings, live-voice key operations, ChatGPT-plan sign-in and chat, and other privileged operations. Window isolation and external-link behavior are configured in the Electron entry points.

The bridge is grouped by capability: canvases, recordings, interview drafts, settings, live voice, ChatGPT plan, updates, and window theme, among others. TypeScript declarations for renderer APIs are in `src/vite-env.d.ts`. The feature and process layers coordinate workflows in the renderer; the main process remains the boundary for local files and protected credentials.

## Local data and interrupted interviews

The app stores its data in Electron's `userData` directory. Canvases and recordings are grouped beneath `userData/canvases/`: an index, an Excalidraw scene per canvas, and each canvas's recordings. A recording uses JSON for the session, WebM for recorded audio, and an optional judge report. Settings are in `settings.json`; the project uses files rather than a database. See [ADR 0002](adr/0002-json-files-under-userdata.md).

An interview in progress is saved separately as a `.draft` and `.draft-audio` beside its recordings. The renderer periodically sends draft state through the bridge; the main process writes the draft atomically and appends audio. The dashboard can offer a draft to resume or finish for feedback. The non-JSON draft suffix keeps ordinary saved-recording readers from treating an unfinished session as a completed recording. See [ADR 0008](adr/0008-interview-drafts-saved-while-running.md).

## Model calls and credentials

OpenRouter-backed calls use the user's OpenRouter key and the shared `chatCompletion()` client. It serves the judge, question generation, chatbot and tutor. Live voice providers use their configured provider credentials through the live bridge; Gemini transcription uses the Gemini client. Credentials and provider routes are not one universal setting.

Typed interviewer replies can instead use an eligible ChatGPT plan. In that mode, sign-in tokens stay in the main process in owner-only `userData/chatgpt-plan.json`, and replies stream through OpenAI's Responses API. A refusal or error does not silently fall back to OpenRouter; the user must switch the billing choice in Settings. The judge, question generation and voice retain their own key paths. See [ADR 0003](adr/0003-chatgpt-plan-without-fallback.md).

## Interview evaluation

For an interview, the judge asks a model to answer forty yes/no checks, five for each of eight rubric dimensions. Each affirmative answer must include a quote from candidate speech or the board evidence made available to the judge. Code validates the answers and quotes; it does not accept a model-written score or hire decision. The judge runs three evaluations, and each check is decided by the majority of usable runs (two agreeing runs are enough). If fewer than two runs are usable, scoring fails rather than treating missing answers as negative votes.

Application code maps the voted checks to dimension scores, computes the overall mean, and applies the level-specific hire rules. A check met after an interviewer hint counts half. A separate feedback call writes explanatory feedback around the already-computed result; any score or decision it offers is ignored. This makes the result deterministic from validated checklist answers and the written rules, but does not establish that the judge agrees with human interviewers. See [ADR 0007](adr/0007-checklist-scoring-with-voted-runs.md).

## Decision records

These records explain the architectural choices described above:

- [ADR 0002: Store canvases and recordings as JSON files under `userData`](adr/0002-json-files-under-userdata.md)
- [ADR 0003: Typed chat on a ChatGPT plan never falls back to OpenRouter](adr/0003-chatgpt-plan-without-fallback.md)
- [ADR 0007: Score interviews with a voted yes/no checklist](adr/0007-checklist-scoring-with-voted-runs.md)
- [ADR 0008: Save a running interview as a draft and offer to resume it](adr/0008-interview-drafts-saved-while-running.md)
