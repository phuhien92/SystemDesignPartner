<p align="center">
  <img src="./docs/logo.svg" width="128" alt="" />
</p>

<h1 align="center">SystemDesignPartner</h1>

<p align="center">
  <strong>AI-powered system design mock interviewer.<br/>Draw. Explain. Get scored — completely free.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/phuhien92/SystemDesignPartner?style=flat-square" alt="Latest Release" />
  <img alt="TypeScript version" src="https://img.shields.io/github/package-json/dependency-version/phuhien92/SystemDesignPartner/dev/typescript">
  <img alt="GitHub Downloads (all assets, all releases)" src="https://img.shields.io/github/downloads/phuhien92/SystemDesignPartner/total">
  <img src="https://img.shields.io/github/stars/phuhien92/SystemDesignPartner?style=flat-square" alt="Stars" />
  <img src="https://img.shields.io/github/license/phuhien92/SystemDesignPartner?style=flat-square" alt="License" />
</p>

<p align="center">
  <sub>Version 1.0.0</sub> · <a href="#quick-start">Install &amp; setup</a> · <a href="https://github.com/phuhien92/SystemDesignPartner/releases">Releases</a>
</p>

---

An Electron desktop app that turns [Excalidraw](https://excalidraw.com) into a full system design interview practice tool. An AI interviewer asks you realistic questions, you draw and explain your architecture on the canvas, and an AI judge scores your performance.

**Use it 100% free (unlimited)** with free models on OpenRouter and Google AI Studio's. No subscriptions, no sign-ups beyond the API keys.

---

## Features

### AI Interview Question Generator

One-click generation of realistic HLD interview questions across **14+ domains** — Messaging & Social, Media & Streaming, Commerce & Payments, Transportation, Cloud Infrastructure, AI/ML, Security, and more.

The generated question is placed directly on your Excalidraw canvas as a text element, so it's always visible while you work — just like having a prompt written on the whiteboard.

You can optionally provide context or hints to steer the question in a specific direction, or let the AI pick a domain at random.

<p align="center">
  <img src="./media/question-gen.gif" alt="Question Generator" />
  <br/><sub>AI-generated interview question placed directly on the canvas</sub>
</p>

---

### Session Recording with Audio

Hit record and start designing. The recorder captures everything happening on the canvas in real time:

- **Every drawing action** — element creation, movement, resizing, connecting arrows, text edits
- **Your voice** — microphone audio recorded alongside your diagram changes
- **Timestamped event timeline** — a complete log of what you drew and when, with millisecond precision

Pause and resume at any time. Each session is saved locally with a compact JSON format and can be exported or copied to clipboard.

After you stop recording, your audio is **automatically transcribed** using Google Gemini. Speech is broken into natural segments with timestamps and merged into your event timeline — so you can see exactly what you said while drawing each component.

<p align="center">
  <img src="./media/recording.gif" alt="Recording in progress" />
  <br/><sub>Recording toolbar with timer, pause/resume, and stop controls</sub>
</p>

---

### AI Interviewer Chatbot

A simulated interviewer that sits alongside your canvas in a chat panel. It behaves like a real interviewer — answers your clarifying questions with realistic numbers and constraints, but **never gives away the solution**.

> *"How many users?"* → *"Let's say around 100 million monthly active users."*
>
> *"Do we need real-time?"* → *"Yes, messages should be delivered in near real-time, under a second."*
>
> *"Should I use SQL or NoSQL?"* → *"That's a design decision for you to make. What trade-offs are you considering?"*

Supports both **text and voice input**. Use the microphone button to speak your question — it's transcribed in real time and sent to the interviewer. Voice input supports two modes: fast **Gemini Live** (WebSocket streaming for low-latency real-time transcription) and fallback **REST** transcription. The full conversation is saved as part of your recording session.

**Speak interview (optional).** The interviewer panel has a **Typed / Speak** toggle in its header, set to Typed by default. Typed interviews use OpenRouter as before. **Speak** has a voice provider choice: **Gemini (free)** uses the Gemini API key you already entered (model `gemini-3.8-live`; on a free key Google may use the audio and replies to improve its products and people may review them, and a free key may not serve users in the EEA, Switzerland or the UK) and **OpenAI (paid)** uses an OpenAI API key (add it in Settings). **Speak** hides the chat panel, leaves the whole canvas to you and shows the interviewer as a round glass face with two eyes at the bottom right, with a collapsible captions card beside it. The eyes show whose turn it is: closed before you start, half open while connecting, open and blinking while it listens, wider while you speak, looking up and aside while it thinks (from the moment a turn is sent, or the session opens, until its reply starts, at most 10 seconds), curved while it speaks, a brief enlargement when you cut it off, and low with the orb dimmed while you are muted. They glance toward the canvas for a moment after you edit a drawing, and if your system asks for reduced motion they cut between poses with no blinking, looping or enlargement, though the glance toward the canvas still cuts in. Press the orb or **Start speaking**, read the notice and allow the microphone; the interviewer opens with the question, listens hands-free and asks one follow-up at a time. Interrupt by speaking or press **Stop reply**; use **Mute**, **Keyboard** to type a line, or **Press to talk** (hold the **Hold to talk** button, or hold Space or Enter while it has focus, or Space after clicking the captions card). A session ends after 30 minutes or after 5 idle minutes, and when you leave Speak, switch canvases or turn the chatbot off. Your voice is never saved. Spoken in a saved practice (below), captions of both sides are saved on your computer with times and sent to your Judge model when you end the interview; spoken outside a practice, captions stay in memory only. Because an audio recording would capture the conversation, you cannot start speaking during a plain recording with audio (end the recording first), and Start recording is disabled while speaking if audio recording is on; canvas-only recording works alongside. In a Typed practice, starting Speak pauses the practice's audio and resumes it when Speak ends, so your voice in Speak is never recorded. The OpenAI key is kept in your operating system's secure storage (never in the settings file or the app window), and OpenAI bills live voice to it by usage (audio and text tokens), separately from OpenRouter.

<p align="center">
  <img src="./media/chatbot.gif" alt="Interviewer Chatbot" />
  <br/><sub>AI interviewer chat with voice input — ask clarifying questions just like a real interview</sub>
</p>

---

### AI Judge & Scoring

When you end a practice, the app writes feedback automatically: a **hire call** for the level you chose at the start (no hire, lean no hire, lean hire or hire) with its confidence, a summary, an **overall score**, and what to keep doing and do differently, with the moments in the interview that show each point. The **Judge model** reads the whole interview: a transcript of everything said, the drawing timeline, and your board as a list of boxes and the arrows between them (taken from the saved board; it does not see a picture, and your question text is left out). The same feedback is on the practice dashboard whenever you want to revisit it.

Press **Tutor** on an interview's feedback or replay to open **Your personal tutor** beside it. Ask why the feedback says what it says, what happened at a moment in the replay, or for a system design idea in plain words. It has read the feedback, the transcript and the board, and a question asked from the replay tells it where the replay stood. It answers with your OpenRouter key and Smart Model, and the conversation stays in memory until you close the app.

The Judge model does not pick the scores. It answers a fixed checklist of 40 yes/no checks (five per dimension), each with a quote from you or your board, three times independently. A check counts when more than half of the runs that answered say yes (two of three when all three answer), and at least two runs must answer or you are asked to try again. The app then turns the checks into **8 dimension scores**, each from 1 to 5 (a check you reached only after an interviewer hint counts half), averages them into the overall score, and applies a written rule for your level to get the hire call. Confidence is high when the three runs' own hire calls agree, medium when they differ by one step, and lower when they differ more or a run failed. Each observation shows the quote (with its time when it comes from what was said or a recorded drawing event), or "Not seen". Typing and speaking count the same. Another model call then writes the summary and what to change from those results; it cannot change a score.

The 8 dimensions:

| Dimension | What it evaluates |
|---|---|
| **Requirements & Scope** | Did you clarify requirements, estimates and what is out of scope? |
| **Problem Navigation** | Did you find the crux early and order your decisions well? |
| **High-Level Architecture** | Is the overall design sound, with clear components and data flow? |
| **Tradeoffs & Reasoning** | Did you compare options and justify your choices? |
| **Deep Dives** | Did you go deep where it mattered most? |
| **Scalability** | Did you address growth, redundancy, queues, caching and hot spots? |
| **Data & API Design** | Is the data model and API contract sound, with failure modes considered? |
| **Communication** | Did you explain your thinking clearly and wrap up end to end? |

Plain recordings (made with the record button outside a practice) keep the manual **Judge** button on their detail view, which writes the older report with strengths and improvements.

<p align="center">
  <img src="./media/judge-report.gif" alt="AI Judge Report" />
  <br/><sub>Detailed judge report with per-dimension scores, strengths, and improvements</sub>
</p>

---

### Recording Playback & Review

Open any past recording from the sidebar to review your performance in detail:

- **Final canvas snapshot** — a rendered preview of your completed diagram
- **Audio playback** — full audio player with seek bar synced to the event timeline
- **Event log** — scroll through every action with timestamps; active events highlight as audio plays
- **Transcription badges** — see transcription status (running, done, or failed)
- **Export** — copy session JSON to clipboard or download as a file

<p align="center">
  <img src="./media/playback.gif" alt="Recording Detail" />
  <br/><sub>Recording review with audio playback synced to the event timeline</sub>
</p>

---

### Multi-Canvas Workspace & More

- **Multiple canvases** — create, rename, and delete canvases, each with their own recordings
- **Auto-save** — your work is saved automatically as you draw, never lose progress
- **Collapsible sidebar** — toggle the canvas list and recordings panel (on the canvas screen)
- **Per-screen top bar** — Settings is always there, and **Practice** returns to the dashboard from any other screen. The canvas name, theme toggle, question generation, record, timer and Judge appear only on the canvas screen. During an interview, the interview bar below the top bar shows the timer, **Pause** / **Resume** and **End interview**
- **Dark & light mode** — full theme support, toggle from the canvas toolbar
- **Configurable models** — swap in any model from OpenRouter or change the transcription model
- **Feature toggles** — enable/disable audio recording, judge, question gen, or chatbot independently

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

Model calls use the keys you enter in Settings, and recordings are kept on your computer.

---

## Quick Start

### Prerequisites

- **Node.js** 22.6+ (the tests strip TypeScript types natively) and **pnpm** 10
- An **OpenRouter API key** — [setup guide](./docs/API_SETUP.md#openrouter)
- A **Google AI Studio API key** — [setup guide](./docs/API_SETUP.md#google-ai-studio-gemini)

### Install & Run

```bash
# Clone the repository
git clone https://github.com/phuhien92/SystemDesignPartner.git
cd SystemDesignPartner

# Install dependencies
pnpm install

# Start the app
pnpm run dev
```

---

## How to Use

<table>
<tr>
<td width="60"><h3>1</h3></td>
<td>
<strong>Add your API keys</strong><br/>
Open <strong>Settings</strong> (gear icon in the top bar) → paste your OpenRouter and Gemini keys.<br/>
<sub>→ <a href="./docs/API_SETUP.md">Step-by-step API setup guide</a> (5 min, both can be free)</sub>
</td>
</tr>
<tr>
<td><h3>2</h3></td>
<td>
<strong>Open the dashboard</strong><br/>
The app opens to your practice dashboard, and you do not need a canvas first: starting a practice creates its own. For free drawing, create canvases (e.g. "Design WhatsApp") from the sidebar whenever you need them.
</td>
</tr>
<tr>
<td><h3>3</h3></td>
<td>
<strong>Start a practice</strong><br/>
The app opens to your practice dashboard. Click <strong>Start a practice</strong>, paste a question or generate one (optionally pick a domain or add a hint), choose your level and Typed or Speak, and start. A practice has its own canvas.
</td>
</tr>
<tr>
<td><h3>4</h3></td>
<td>
<strong>Design and talk it through</strong><br/>
The whole interview is saved from Start to End. Draw your architecture and use the <strong>Interviewer Chat</strong> (typed or Speak) to ask clarifying questions. Free drawing and plain recording are still available from the canvas.
</td>
</tr>
<tr>
<td><h3>5</h3></td>
<td>
<strong>End the interview</strong><br/>
Click <strong>End interview</strong>. Your drawing, chat or captions, and time are saved, and feedback with a hire call for your chosen level is written automatically.
</td>
</tr>
<tr>
<td><h3>6</h3></td>
<td>
<strong>Review your feedback</strong><br/>
Every interview is listed on the dashboard. Open one to read its hire call, scores and what to do differently, and press <strong>Tutor</strong> to ask about it. Plain recordings still open from the sidebar, where <strong>Judge</strong> runs the evaluation as before.
</td>
</tr>
</table>

---

## Privacy & Keys

- **API keys** are entered in Settings. The OpenAI key is kept in your operating system's secure storage, not in the settings file.
- **ChatGPT plan sign-in** tokens stay in the main process and in a file only you can read. **Sign out** revokes them.
- **What leaves your computer:** the interview transcript and board go to your Judge model when you end an interview; audio goes to Gemini for transcription, and Speak audio goes to the voice provider you chose. Question text is left out of what the Judge sees.
- **What stays local:** recordings and interview records are saved as files on your computer. Tutor conversations are kept in memory only and are gone when you close the app.

## Configuration

All settings are accessible from the **Settings** dialog:

### API Keys
| Key | Used For |
|---|---|
| OpenRouter API Key | Judge evaluation, question generation, interviewer chatbot, tutor |
| Gemini API Key | Audio transcription (speech → text) |
| OpenAI API Key | Optional. Live spoken interviews with the OpenAI provider (OpenAI Realtime, billed separately by OpenAI); the Gemini provider uses the Gemini key above |

### Typed interviews on your ChatGPT plan (optional)
Under **Settings → Typed interview billing** you can choose **ChatGPT plan** instead of your OpenRouter key for typed interviewer replies. Press **Continue with ChatGPT**, sign in in your browser, and typed replies use the plan allowance of your ChatGPT account through OpenAI's local plan-access flow. Sign-in tokens stay on your computer in a file only you can read, and **Sign out** revokes them. **Use a different ChatGPT account** revokes the current session and registers the app again under the account you sign in with.

- Only typed interviewer replies use your plan. Judge, question generation and voice stay on their own keys.
- If your plan can't be used (not eligible, usage limit reached, or OpenAI unavailable), the chat shows the reason. It never switches to your OpenRouter key on its own.
- Manage usage and app access at [chatgpt.com/settings/usage](https://chatgpt.com/settings/usage). OpenAI describes this flow as a preview, so availability can change.

### Models
| Model Slot | Default | Purpose |
|---|---|---|
| Audio Model | `gemini-3.5-transcribe-live` | Audio → text transcription via Google AI |
| Smart Model | `nvidia/nemotron-3-ultra-550b-a55b:free` | Judge evaluation (needs strong reasoning) and the tutor |
| Fast Model | `google/gemini-3.1-flash-lite` | Question gen & chatbot (speed matters) |
| Live Voice Model | `gpt-realtime-2.1-mini` | Live spoken interviews via OpenAI Realtime |

> You can swap in **any model** available on OpenRouter — including free open-source models like Llama and Gemma. Browse models at [openrouter.ai/models](https://openrouter.ai/models).

### Feature Toggles
| Feature | Default |
|---|---|
| Audio Recording | On |
| Audio Transcription | On |
| Judge | On |
| Question Generation | On |
| Chatbot | On |

Toggle any feature on/off based on your needs.

---

## Building from Source

### Build Commands

```bash
pnpm run dev          # Dev server + Electron
pnpm run build        # TypeScript compile + Vite production build
pnpm run typecheck    # Type-check the renderer and Electron code
pnpm test             # Unit tests, plus the ChatGPT plan and Speak timing suites
pnpm run judge:consistency  # Optional: runs the judge on reference interviews with your key; --dry-run needs none
pnpm run dist:mac     # macOS → release/*.dmg + .zip
pnpm run dist:linux   # Linux → release/*.AppImage + .tar.xz
pnpm run dist:win     # Windows → release/*.exe (NSIS installer + portable)
```

### Tech Stack

- **Electron** — desktop shell
- **React 18** + **TypeScript** (strict) — UI
- **Vite** — build tool
- **Excalidraw** — canvas engine
- **Radix UI** — accessible dialog & scroll components
- **Keen** design system stylesheet, themed in ink
- **Lucide** — icons
- **CVA** — component styling

### Project Structure

Organized using [Feature-Sliced Design](https://feature-sliced.design/) architecture:

```
src/
├── app/           # Providers (Settings, Toast)
├── entities/      # Domain types (canvas, chatbot, chatgpt-plan, interview, recording, settings)
├── features/      # Feature modules (canvas, chatbot, interviews, judge, questions, recorder, settings, tutor)
├── pages/         # EditorPage — the one screen; owns app state
├── processes/     # Flows across features (canvas, chatbot, interview, recording)
├── shared/        # Components, lib (ai, audio, canvas, gemini, geminiLive, orb, realtime), utils
├── widgets/       # Composite blocks (Sidebar, Toolbar, ChatbotPanel, ToastContainer)
├── styles.css     # All styles (single file)
└── vite-env.d.ts  # Window API type declarations
electron/
├── main.ts        # Electron main process — all file I/O via IPC handlers
├── preload.ts     # Context bridge — exposes canvasAPI, recordingAPI, settingsAPI, recorderAPI, liveAPI, chatgptPlanAPI
└── chatgptPlan/   # ChatGPT plan sign-in and token storage (tokens never leave the main process)
```

---

## Contributing

Contributions are welcome! Feel free to open issues, suggest features, or submit pull requests.

---

## License

MIT — use it, modify it, ship it.
