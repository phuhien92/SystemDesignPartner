# Agent instructions

`CLAUDE.md` is a symlink to this file. Edit this one. `tests/agents/agents-md.test.ts` keeps it under a size budget, checks every path it names exists, and checks the Electron version below against `package.json`.

## Project

SystemDesignPartner is an Electron desktop app for practising system design interviews. Users draw on an Excalidraw canvas, record sessions with audio, talk or type with an AI interviewer, and get AI-scored evaluations.

## Stack

- Electron 32, React 18, TypeScript (strict), Vite with `vite-plugin-electron`, Excalidraw 0.18
- Radix UI primitives, Lucide icons, vanilla CSS in one file (`src/styles.css`)
- pnpm only (`pnpm-lock.yaml`, version pinned in `package.json`). No Tailwind, no state management library, no utility libraries

## Structure

Feature-sliced: `shared` < `entities` < `features` < `processes` < `widgets` < `pages` < `app`. Import from layers to the left. One exception exists today: `src/widgets/ToastContainer/ToastContainer.tsx` reads the toast context from `src/app/providers/`.

```
electron/
  main.ts            # Main process: all file I/O through IPC handlers
  preload.ts         # Context bridge: canvasAPI, recordingAPI, settingsAPI, recorderAPI, liveAPI, interviewDraftAPI, chatgptPlanAPI, updatesAPI
  chatgptPlan/       # ChatGPT plan sign-in, token storage, Responses streaming. Tokens never leave the main process
src/
  App.tsx            # Providers + EditorPage
  app/providers/     # Settings and toast contexts
  entities/          # Types per domain (canvas, chatbot, chatgpt-plan, recording, settings)
  features/          # canvas, chatbot, interviews, judge, questions, recorder, settings, tutor, updates, whats-new (api/, lib/, model/, ui/)
  processes/         # Hooks that run a flow across features (useCanvasProcess, useChatbotProcess, useLiveInterview, useInterviewProcess, useRecordingProcess)
  widgets/           # ChatbotPanel, Sidebar, Toolbar, ToastContainer
  pages/EditorPage/  # The one screen; owns app state with the process hooks
  shared/            # components/ (ui primitives, GlassFace), lib/ (ai, audio, canvas, gemini, geminiLive, orb, realtime)
  styles.css         # All CSS
  vite-env.d.ts      # window.*API types
docs/adr/            # Architecture decision records
scripts/             # make-logo.mjs, render-icon.mjs, install-mac.sh
tests/               # node --test suites by area; Vitest for the ChatGPT plan flow and the Speak orb timing
```

## Key patterns

- **Security**: the window runs with `contextIsolation` and a preload bridge (`electron/main.ts`); the Vite dev server binds to 127.0.0.1 only. A link that asks for a new window opens in the system browser, web pages only, and never in an app window (`electron/externalLinks.ts`).
- **IPC bridge**: the main process does all file I/O. The renderer calls `window.canvasAPI.*`, `window.recordingAPI.*` and so on, typed in `src/vite-env.d.ts`.
- **No database**: JSON files under `userData/canvases/` (`index.json`, `.excalidraw` per canvas, `recordings/{sessionId}.json`, `.webm` audio, `.judge.json` reports). A running interview is kept as `{sessionId}.draft` and `.draft-audio` beside them (`electron/interviewDrafts.ts`, never `.json`) and offered as Resume on the dashboard (`docs/adr/0008-interview-drafts-saved-while-running.md`). Settings in `userData/settings.json`. ChatGPT plan credentials in `userData/chatgpt-plan.json`, owner-only, main process only. See `docs/adr/0002-json-files-under-userdata.md`.
- **Recording engine**: `Recorder` (`src/features/recorder/model/Recorder.ts`) diffs Excalidraw scene snapshots into semantic events (element_created, element_moved, text_edited...), coalesces rapid changes, snapshots every 10 events, and supports pause and resume. `AudioRecorder` (`src/shared/lib/audio/AudioRecorder.ts`) records WebM chunks alongside. Schema version "1.5".
- **AI calls**: OpenRouter goes through `chatCompletion()` in `src/shared/lib/ai/chatCompletion.ts` (3 retries, exponential backoff, 2 minute timeout), shared by the judge, the chatbot, question generation and the tutor. Typed interviewer replies on a ChatGPT plan go through `window.chatgptPlanAPI` to `electron/chatgptPlan/` and never fall back to OpenRouter (`docs/adr/0003-chatgpt-plan-without-fallback.md`). Transcription uses Gemini in `src/shared/lib/gemini/geminiClient.ts`, with a structured JSON output schema and chunking for long audio.
- **Saved interviews**: a practice runs an interview from Start to End and is saved as a recording with kind "interview", the level chosen at start and a transcript (Speak keeps captions only, never voice). End writes judge feedback with a hire call. An interview keeps a snapshot on every board event, so the replay (`src/features/interviews/model/replay.ts`), opened from its feedback page, can show the board and transcript at any moment on the one pause-free session clock. The tutor (`src/features/tutor/`) beside the feedback and replay answers questions with the smart model on the OpenRouter key, reading the same interview record as the coaching call (level included; the three scoring runs never see the level) plus the feedback; its conversations stay in memory, never saved (`docs/adr/0006-tutor-on-openrouter-in-memory.md`); its message list and box are Keen's Chat, as is the interviewer chat's typed mode, which stays mounted while hidden (`docs/adr/0009-tutor-on-keens-chat.md`, `docs/adr/0010-interviewer-chat-on-keens-chat.md`). The app opens to the practice dashboard (`src/features/interviews/`, `src/processes/interview/`), styled by Keen's stylesheet (`@keen/design-system`) themed in ink in `src/styles.css`.
- **Speak orb**: `src/shared/lib/orb/orbState.ts` maps the live session to a state and `src/shared/lib/orb/eyePose.ts` gives each state its eye pose; `src/widgets/ChatbotPanel/OrbEyes.tsx` animates them over the glass face, and `OrbSquares.tsx` turns its two squares (`squareSpin.ts`).
- **What's new**: every pull request adds a file under `release-notes/changes/` (a note, or an exclusion with a reason); CI checks it (`scripts/release-notes.ts`, rules in `docs/release-notes.md`). A build packs the notes and shows unseen ones at the top of the dashboard once; the record is `userData/whats-new.json` (`electron/whatsNew.ts`, `src/features/whats-new/`, `docs/adr/0011-whats-new-note-per-build.md`).
- **Updates**: `electron/updates.ts` checks GitHub's latest release at launch, every 4 hours, on request; a newer one shows an Update popover (`src/features/updates/`, `docs/adr/0015-update-notice-from-github-releases.md`).
- **Prompts**: the chatbot prompt (`src/features/chatbot/api/buildChatbotPrompt.ts`) never reveals solutions. The judge (`src/features/judge/`) sends the board as boxes and arrows with the timeline. An interview is scored by three runs of a 40-check yes/no rubric (`src/features/interviews/model/checklist.ts`), voted 2 of 3, with a written hire rule per level; the model writes no scores (`docs/adr/0007-checklist-scoring-with-voted-runs.md`). Reference interviews in `tests/interviews/reference/` back `pnpm run judge:consistency`, which calls the real model and runs only on request.

## Commands

```
pnpm run dev         # Dev server + Electron
pnpm run judge:consistency  # On request: real-model check against the reference interviews (needs OPENROUTER_API_KEY; --dry-run needs none)
pnpm run typecheck   # tsc --noEmit for the renderer and node configs
pnpm run build       # Compile + Vite production build
pnpm run icon        # App icon from docs/logo.svg (needs a display; see docs/adr/0004)
pnpm run dist:mac    # Package macOS (also dist:linux, dist:win)
pnpm test            # node --test for pure modules (the app-icon tests start Electron, under xvfb-run on headless Linux; the Mac installer tests are skipped on Windows), then Vitest for the ChatGPT plan flow against a fake OpenAI server and for the Speak orb timing through the real live-interview hook and both voice adapters against fake transports
```

CI (`.github/workflows/ci.yml`) runs typecheck and tests on every pull request and push to main, plus a secret scan A release-please pull request gets no CI run; the release job runs typecheck and tests itself.

A release happens by merging the open release pull request that release-please keeps (`.github/workflows/release.yml`): it tags vX.Y.Z, attaches both Mac DMGs and publishes the Homebrew cask. Never bump the version or edit `CHANGELOG.md` by hand (`docs/adr/0012-release-with-release-please-and-mac-dmgs.md`).

## How to add things

- **IPC channel**: handler in `electron/main.ts`, expose in `electron/preload.ts`, type in `src/vite-env.d.ts`
- **Setting**: field and default in `src/entities/settings/model/types.ts`, UI in `src/features/settings/ui/SettingsDialog.tsx`
- **Recorded action**: add to the `RecordedAction` union in `src/entities/recording/model/types.ts`, emit with `recorder.recordCustomEvent()`
- **AI prompt change**: `src/features/judge/api/buildJudgePrompt.ts`, `src/features/chatbot/api/buildChatbotPrompt.ts` or `src/features/questions/api/generateQuestion.ts`
- **Logo change**: geometry in `scripts/make-logo.mjs`, then `node scripts/make-logo.mjs` and `pnpm run icon`

## Rules

- Named exports only. `import type` for type-only imports. Functional components and hooks only.
- TypeScript strict. No `any` unless unavoidable (Excalidraw types are loose).
- All styles in `src/styles.css`: no CSS modules, CSS-in-JS or Tailwind. UI follows `.unslop-anything/design-system.md`; do not add a second palette, font or radius.
- Native APIs (`fetch`, `crypto.randomUUID()`), no axios, no lodash. (`class-variance-authority` stays for the shared UI primitives.)
- Canvas theme goes through `normalizeCanvasTheme()`: only "dark" or "light". The Excalidraw component is keyed by `activeCanvasId` to remount on switch.
- Bump the recording schema version (now "1.5") when the session format changes.
- A new dependency or AI provider route, an IPC or storage format change, or a `schemaVersion` bump ships with a decision record in `docs/adr/` (see its README). Read the records before undoing a past choice.
- Tests never touch the real `userData` folder.
- Pull requests fill in `.github/pull_request_template.md`.

## Behavioral Guidelines

These guidelines reduce common LLM coding mistakes. Bias toward caution over speed.

### 1. Think Before Coding
Don't assume. Don't hide confusion. Surface tradeoffs.

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### 2. Simplicity First
Minimum code that solves the problem. Nothing speculative.

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.
- Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### 3. Surgical Changes
Touch only what you must. Clean up only your own mess.

**When editing existing code:**
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

**When your changes create orphans:**
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.
- **The test:** Every changed line should trace directly to the user's request.

### 4. Goal-Driven Execution
Define success criteria. Loop until verified.

**Transform tasks into verifiable goals:**
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

**For multi-step tasks, state a brief plan:**
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.
