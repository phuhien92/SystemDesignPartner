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

There is no single master prompt for every role. Each feature builds its own prompt or instruction set: `generateQuestion()` asks for one question in a fixed JSON shape, the typed interviewer uses the chatbot prompt builder, the live interviewer has separate spoken-interview instructions, and the judge has separate checklist and feedback prompts. The question entered or generated for a practice is supplied to the interviewer; the interviewer's instructions constrain its role, pacing and behavior. See `src/features/questions/api/generateQuestion.ts`, `src/features/chatbot/api/buildChatbotPrompt.ts`, and `src/features/chatbot/api/buildLiveInterviewerPrompt.ts`.

Question generation can use a selected domain or choose for itself. When no domain is supplied, code randomly selects one of the fourteen listed domains or leaves the choice open to the model; the free-choice outcome has weight five against one per listed domain. Optional context is added as a user hint. The model is asked for a short title and a realistic, open-ended HLD question, returned as JSON; it is not passed through a separate question-refinement prompt. For an interview started with a user's own question, the app uses that question rather than silently rewriting it.

Typed interviewer replies can instead use an eligible ChatGPT plan. In that mode, sign-in tokens stay in the main process in owner-only `userData/chatgpt-plan.json`, and replies stream through OpenAI's Responses API. A refusal or error does not silently fall back to OpenRouter; the user must switch the billing choice in Settings. The judge, question generation and voice retain their own key paths. See [ADR 0003](adr/0003-chatgpt-plan-without-fallback.md).

## Interview evaluation and feedback

The main evaluation uses a fixed pipeline rather than one free-form scoring call:

```mermaid
flowchart TD
  Q[Question entered or generated] --> I[Typed or live interviewer]
  I <--> P[Candidate: speech, chat and board]
  P --> R[Recording: transcript, board events and level]
  R --> B[Build judge evidence and checklist prompt]
  B --> C[Three model runs answer 40 yes/no checks]
  C --> D[Validate each answer and its supporting quote]
  D --> E[Vote each check across usable runs]
  E --> F[Code computes dimension and overall scores]
  F --> G[Code applies level rules and hire decision]
  G --> H[Separate model call writes explanatory feedback]
  H --> J[Save judge report beside recording]
```

For an interview, the judge asks a model to answer forty yes/no checks, five for each of eight rubric dimensions. Each affirmative answer must include a quote from candidate speech or the board evidence made available to the judge. Code validates the answers and quotes; it does not accept a model-written score or hire decision. The judge runs three evaluations, and each check is decided by the majority of usable runs (two agreeing runs are enough). If fewer than two runs are usable, scoring fails rather than treating missing answers as negative votes.

Application code maps the voted checks to dimension scores, computes the overall mean, and applies the level-specific hire rules. A check met after an interviewer hint counts half. A separate feedback call writes explanatory feedback around the already-computed result; any score or decision it offers is ignored. The saved report contains the result and written feedback. This makes the result deterministic from validated checklist answers and the written rules, but does not establish that the judge agrees with human interviewers. See [ADR 0007](adr/0007-checklist-scoring-with-voted-runs.md).

## Human review and evaluation

Human agreement with the judge has not been measured. The repository's judge consistency harness compares judge output with hand-labeled reference interviews; it is not a human-scoring interface and its current references do not establish human agreement.

A human-review study would require independent interviewers to score the same recordings without seeing the judge's feedback, then compare human-to-human agreement with judge-to-human agreement. One proposed collection method is to record practices with judging disabled before they are ended, have reviewers independently mark the rubric checks and their own hire call from the replay, then run the judge on those same sessions. The current app does not provide a blinded review screen, and the existing consistency harness reads its frozen reference set rather than arbitrary multi-reviewer files. Treat this as a proposed evaluation method, not an existing capability or result.

## Trade-offs and limits

The app keeps the board, interviewer, recording, feedback and replay in one local practice workflow. That reduces the setup needed to run and review a session, but it does not remove provider setup: model features use provider-specific keys or an eligible ChatGPT plan, and provider availability and limits still apply.

The judge uses a fixed checklist, quote validation, repeated runs and code-owned scoring rules instead of asking a model to invent a score and hire decision. This makes the path inspectable and the final score reproducible from the validated answers and rubric rules. It does not make the model's answers correct: quotes may support a claim without proving the design is sound, repeated runs from one configured judge are not independent human opinions, and agreement with experienced interviewers has not been measured. The bars and hint weighting are explicit code choices that still need human evaluation.

File-based storage is straightforward to inspect and back up, but it has no database transactions or query engine; a crash during an ordinary file write can leave a partial file. Drafts reduce the amount of interview work at risk on interruption, but periodic saving cannot guarantee that the most recent events reach disk.

## What users should understand

SystemDesignPartner is a practice tool that combines an interview workflow and AI-generated prompts and feedback. The models generate interviewer replies and judge evidence; application code manages the session, validates cited evidence, votes checklist answers, computes scores and applies the hire rules. That separation is why the app is more than a thin model interface, but it does not make the model's judgment reliable by itself.

It is not a substitute for an interviewer, a guarantee of a hiring outcome, or evidence that its rubric predicts real interview performance. Treat the score as structured coaching feedback, and review the evidence and written feedback rather than relying on the hire label alone.

Important questions remain open: how closely does the judge agree with independent interviewers, which rubric checks and level thresholds need calibration, and how do provider choice and model changes affect consistency? The repository does not yet answer these questions with human-scored outcome data.

## Decision records

These records explain the architectural choices described above:

- [ADR 0002: Store canvases and recordings as JSON files under `userData`](adr/0002-json-files-under-userdata.md)
- [ADR 0003: Typed chat on a ChatGPT plan never falls back to OpenRouter](adr/0003-chatgpt-plan-without-fallback.md)
- [ADR 0007: Score interviews with a voted yes/no checklist](adr/0007-checklist-scoring-with-voted-runs.md)
- [ADR 0008: Save a running interview as a draft and offer to resume it](adr/0008-interview-drafts-saved-while-running.md)
