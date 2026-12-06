<p align="center">
  <img src="./docs/logo.svg" width="128" alt="" />
</p>

<h1 align="center">SystemDesignPartner</h1>

<p align="center">
  <strong>AI-powered system design mock interviewer.<br/>Draw. Explain. Get scored — completely free.</strong>
</p>

<p align="center">
  <sub>Version 1.0.0 <!-- x-release-please-version --></sub> · <a href="#quick-start">Install &amp; setup</a> · <a href="https://github.com/phuhien92/SystemDesignPartner/releases">Releases</a>
</p>

---

A local-first desktop app for system design interview practice. An AI interviewer asks a realistic question, you draw and explain your design on an [Excalidraw](https://excalidraw.com) canvas, and an AI judge scores it.

- **Local first.** Your interviews, drawings, recordings and feedback are saved as files on your computer.
- **Your own AI keys.** You bring your OpenRouter and Gemini keys, so you pay the providers' rates for what you use. The app itself has no subscription.
- **Low cost.** Free models on OpenRouter and Google AI Studio work out of the box, and you choose the model for each job.

<p align="center">
  <img src="./media/dashboard.png" width="720" alt="The practice dashboard, with no interviews yet" />
  <br/><sub>The practice dashboard</sub>
</p>

---

## Features

- **Practice interviews.** Start a practice, paste a question or generate one across 14+ domains, choose your level, and talk it through in Typed or Speak. The whole interview is saved from Start to End.
- **Interviewer chat.** The interviewer answers clarifying questions with realistic numbers, but never gives away the solution. Speak uses voice; see [Speak interviews](./docs/speak-interviews.md).
- **Scored feedback.** Ending a practice writes a hire call for your level, an overall score and what to change. See [how the judge scores](./docs/judge-scoring.md).
- **Replay and tutor.** Replay the board and transcript at any moment, and ask the personal tutor about the feedback or the replay. Articles the tutor points to show as links under its answer and open in your browser.
- **Recording.** Record the canvas and your voice. Recordings are transcribed with Google Gemini and kept on your computer, with pause and resume and export.
- **Canvases.** Create, rename and delete canvases. Work is saved as you draw. Dark and light themes.

---

## How It Works

```
Start a practice ──> draw on the canvas and talk with the interviewer (typed or Speak)
        │
End interview ──> saved: the drawing timeline, the transcript and the time
        │
Judge ──> 40 yes/no checks, three scoring runs, two of three must agree ──> 8 scores ──> hire call
        │
Feedback ──> replay the board and transcript, or ask the Tutor
```

Model calls use the keys you enter in Settings. Recordings are kept on your computer.

---

## Quick Start

### Download for Mac

Download the installer for your Mac from the [latest release](https://github.com/phuhien92/SystemDesignPartner/releases/latest):

- [Apple silicon (M1 and later)](https://github.com/phuhien92/SystemDesignPartner/releases/latest/download/SystemDesignPartner-arm64.dmg)
- [Intel](https://github.com/phuhien92/SystemDesignPartner/releases/latest/download/SystemDesignPartner-x64.dmg)

The app is not signed yet, so macOS asks you to confirm the first time you open it:

1. Open the `.dmg` and drag **SystemDesignPartner** to **Applications**.
2. Open it. macOS says it could not verify the app.
3. Go to **System Settings → Privacy & Security**, press **Open Anyway** and enter your password.

Updating means downloading the newest installer and repeating these steps. Windows and Linux run from source for now.

Homebrew is a backup way to install on a Mac. A Homebrew copy updates with `brew upgrade` instead of a new download.

```sh
brew install --cask phuhien92/tap/systemdesignpartner
```

### Run from source

#### Prerequisites

- **Node.js** 22.6+ and **pnpm** 10
- An **OpenRouter API key**: [setup guide](./docs/API_SETUP.md#openrouter)
- A **Google AI Studio API key**: [setup guide](./docs/API_SETUP.md#google-ai-studio-gemini)

#### Install & Run

```bash
git clone https://github.com/phuhien92/SystemDesignPartner.git
cd SystemDesignPartner
pnpm install
pnpm run dev
```

### Your first practice

1. **Add your keys.** Open **Settings** (gear icon, top left) and paste your OpenRouter and Gemini keys. See the [API setup guide](./docs/API_SETUP.md).
2. **Start a practice.** From the dashboard, click **Start a practice**, pick or generate a question, choose your level and Typed or Speak.
3. **Talk it through.** Draw on the canvas and use the interviewer chat.
4. **End the interview.** Click **End interview** to save it and write the feedback.
5. **Review.** Open the interview from the dashboard to read its feedback, press **Tutor** to ask about it, or open a plain recording from the sidebar to run **Judge**.

---

## Privacy & Keys

- **API keys** are entered in Settings. The OpenAI key is kept in your operating system's secure storage, not in the settings file.
- **ChatGPT plan** sign-in tokens stay on your computer. See [ChatGPT plan billing](./docs/chatgpt-plan.md).
- **What leaves your computer:** the transcript and board go to the Judge model when you end an interview. Audio goes to Gemini for transcription, and Speak audio goes to the voice provider you chose. Question text is left out of what the Judge sees.
- **What stays local:** recordings and interview records are saved as files on your computer. Tutor conversations stay in memory until you close the app.

---

## Configuration

All settings are in the **Settings** dialog.

### API keys

| Key | Used for |
|---|---|
| OpenRouter | Judge, question generation, interviewer chat, tutor |
| Gemini | Audio transcription (speech → text) |
| OpenAI (optional) | Live spoken interviews with the OpenAI provider |

### Models

| Slot | Default | Purpose |
|---|---|---|
| Audio Model | `gemini-3.5-transcribe-live` | Audio → text transcription via Google AI |
| Smart Model | `nvidia/nemotron-3-ultra-550b-a55b:free` | Judge evaluation and the tutor |
| Fast Model | `google/gemini-3.1-flash-lite` | Question generation and chat |
| Live Voice Model | `gpt-realtime-2.1-mini` | Live spoken interviews via OpenAI Realtime |

Any model on [OpenRouter](https://openrouter.ai/models) can be used.

### Feature toggles

Audio recording, audio transcription, Judge, question generation and chatbot are each on by default and can be turned off.

### Typed interviews on your ChatGPT plan (optional)

Under **Settings → Typed interview billing**, typed interviewer replies can use your ChatGPT plan instead of your OpenRouter key. See [ChatGPT plan billing](./docs/chatgpt-plan.md).

---

## Building from Source

### Commands

```bash
pnpm run dev               # Dev server + Electron
pnpm run build             # TypeScript compile + Vite production build
pnpm run typecheck         # Type-check the renderer and Electron code
pnpm test                  # Unit tests, plus the ChatGPT plan and Speak timing suites
pnpm run judge:consistency # Optional: runs the judge on reference interviews with your key; --dry-run needs none
pnpm run dist:mac          # macOS → release/*.dmg + .zip
pnpm run dist:linux        # Linux → release/*.AppImage + .tar.xz
pnpm run dist:win          # Windows → release/*.exe (NSIS installer + portable)
```

### Tech stack

- **Electron** (desktop shell), **React 18** and **TypeScript** (strict)
- **Vite** (build), **Excalidraw** (canvas)
- **Radix UI** (dialogs, scroll areas), **Lucide** (icons), **CVA** (component variants)
- **Keen** design system stylesheet, themed in ink

### Project structure

Organized with [Feature-Sliced Design](https://feature-sliced.design/):

```
src/
├── app/           # Providers (Settings, Toast)
├── entities/      # Domain types (canvas, chatbot, chatgpt-plan, interview, recording, settings)
├── features/      # Feature modules (canvas, chatbot, interviews, judge, questions, recorder, settings, tutor)
├── pages/         # EditorPage: the one screen; owns app state
├── processes/     # Flows across features (canvas, chatbot, interview, recording)
├── shared/        # Components, lib (ai, audio, canvas, gemini, geminiLive, orb, realtime), utils
├── widgets/       # Composite blocks (Sidebar, Toolbar, ChatbotPanel, ToastContainer)
├── styles.css     # All styles (single file)
└── vite-env.d.ts  # Window API type declarations
electron/
├── main.ts        # Electron main process: all file I/O via IPC handlers
├── preload.ts     # Context bridge: canvasAPI, recordingAPI, settingsAPI, recorderAPI, liveAPI, chatgptPlanAPI
└── chatgptPlan/   # ChatGPT plan sign-in and token storage (tokens never leave the main process)
```

Design decisions are recorded in [`docs/adr/`](./docs/adr/).

---

## Contributing

Contributions are welcome. Open an issue or a pull request.

---

## License

MIT. See [LICENSE](./LICENSE).
