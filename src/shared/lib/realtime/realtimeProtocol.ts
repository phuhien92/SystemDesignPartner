// Pure protocol and policy helpers for the OpenAI Realtime live interview.
// No imports on purpose: tests/realtime runs this file directly under Node.
// Audio itself travels over WebRTC; only JSON events pass through here.

export const REALTIME_VOICE = "marin";
export const CANDIDATE_TRANSCRIPTION_MODEL = "gpt-4o-mini-transcribe";
export const DEFAULT_REALTIME_MODEL = "gpt-realtime-2.1-mini";

// A tap shorter than this holds too little speech to commit.
export const MIN_PUSH_TO_TALK_MS = 400;
// Lets the last audio of a press-to-talk answer reach the service before it is committed.
export const PUSH_TO_TALK_TAIL_MS = 250;

export const SESSION_WARN_MS = 25 * 60 * 1000;
export const SESSION_CAP_MS = 30 * 60 * 1000;
export const SESSION_IDLE_MS = 5 * 60 * 1000;

// A connection that has not reported session.updated by then is abandoned.
export const START_TIMEOUT_MS = 20 * 1000;
// Every reconnect opens a new paid session, so a session gets one reconnect in its whole life, never more.
export const MAX_RECONNECTS = 1;
// A connection reported "disconnected" often recovers on its own; give it this long before replacing it.
export const DISCONNECT_GRACE_MS = 3 * 1000;
// A replacement made at the instant of a drop, or on waking from sleep, meets a network that is not back yet.
export const RECONNECT_DELAY_MS = 2 * 1000;

export type TurnMode = "auto" | "push";

export type ServerEvent =
  | { type: "session_updated" }
  | { type: "speech_started" }
  | { type: "speech_stopped" }
  | { type: "response_created" }
  | { type: "response_done" }
  | { type: "output_started" }
  | { type: "output_stopped" }
  | { type: "assistant_text_delta"; itemId: string; text: string }
  | { type: "assistant_text_done"; itemId: string; text: string }
  | { type: "user_committed"; itemId: string }
  | { type: "user_transcript"; itemId: string; text: string }
  | { type: "error"; message: string };

type Raw = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function parseServerEvent(raw: string): ServerEvent | null {
  let data: Raw;
  try {
    data = JSON.parse(raw) as Raw;
  } catch {
    return null;
  }
  switch (data.type) {
    case "session.updated":
      return { type: "session_updated" };
    case "input_audio_buffer.speech_started":
      return { type: "speech_started" };
    case "input_audio_buffer.speech_stopped":
      return { type: "speech_stopped" };
    case "response.created":
      return { type: "response_created" };
    case "response.done":
      return { type: "response_done" };
    case "output_audio_buffer.started":
      return { type: "output_started" };
    case "output_audio_buffer.stopped":
    case "output_audio_buffer.cleared":
      return { type: "output_stopped" };
    case "response.output_audio_transcript.delta":
    case "response.audio_transcript.delta":
      return { type: "assistant_text_delta", itemId: str(data.item_id), text: str(data.delta) };
    case "response.output_audio_transcript.done":
    case "response.audio_transcript.done":
      return { type: "assistant_text_done", itemId: str(data.item_id), text: str(data.transcript) };
    case "input_audio_buffer.committed":
      return { type: "user_committed", itemId: str(data.item_id) };
    case "conversation.item.input_audio_transcription.completed":
      return { type: "user_transcript", itemId: str(data.item_id), text: str(data.transcript) };
    case "error": {
      const err = data.error as { message?: unknown } | undefined;
      return { type: "error", message: str(err?.message) || "Realtime service error" };
    }
    default:
      return null;
  }
}

function turnDetection(mode: TurnMode): Raw | null {
  // Low eagerness gives thinking pauses the most room, at the cost of waiting up to about 8 seconds
  // after speech ends. It still cut in on some pauses in a real session.
  return mode === "auto"
    ? { type: "semantic_vad", eagerness: "low", create_response: true, interrupt_response: true }
    : null;
}

export function buildSessionUpdate(instructions: string, mode: TurnMode): Raw {
  return {
    type: "session.update",
    session: {
      type: "realtime",
      output_modalities: ["audio"],
      instructions,
      audio: {
        input: {
          transcription: { model: CANDIDATE_TRANSCRIPTION_MODEL },
          turn_detection: turnDetection(mode),
        },
        output: { voice: REALTIME_VOICE },
      },
    },
  };
}

export function buildTurnModeUpdate(mode: TurnMode): Raw {
  return {
    type: "session.update",
    session: { type: "realtime", audio: { input: { turn_detection: turnDetection(mode) } } },
  };
}

export type LiveState = {
  mode: TurnMode;
  muted: boolean;
  responseActive: boolean;
  playing: boolean;
  audioSeenInResponse: boolean;
  // Set by the first session.updated only: later ones come from mode switches.
  openingSent: boolean;
  // The interviewer caption whose audio has not finished playing; it can outlive its transcript.
  captionItemId: string | null;
  // Captions of replies cut short; later text for them was never heard.
  interruptedItems: string[];
};

export type LiveEffect =
  | { kind: "stopPlayback" }
  | { kind: "playbackStarted" }
  | { kind: "playbackStopped" }
  | { kind: "firstAudio" }
  | { kind: "markInterrupted"; itemId: string }
  | { kind: "caption"; role: "user" | "assistant"; itemId: string; text: string; final: boolean }
  | { kind: "sendOpening" }
  | { kind: "error"; message: string };

export type Step = { state: LiveState; send: Raw[]; effects: LiveEffect[] };

export function initialLiveState(mode: TurnMode): LiveState {
  return {
    mode,
    muted: false,
    responseActive: false,
    playing: false,
    audioSeenInResponse: false,
    openingSent: false,
    captionItemId: null,
    interruptedItems: [],
  };
}

function interrupt(state: LiveState, send: Raw[]): Step {
  const active = state.responseActive || state.playing;
  const effects: LiveEffect[] = [];
  const interrupted = [...state.interruptedItems];
  if (active) effects.push({ kind: "stopPlayback" });
  if (state.captionItemId && !interrupted.includes(state.captionItemId)) {
    interrupted.push(state.captionItemId);
    effects.push({ kind: "markInterrupted", itemId: state.captionItemId });
  }
  return {
    state: { ...state, responseActive: false, playing: false, captionItemId: null, interruptedItems: interrupted },
    send,
    effects,
  };
}

// Stop what the interviewer is saying: cancel an in-flight response and flush
// the audio the service already queued. The service tracks what was heard.
export function stopReply(state: LiveState): Step {
  const send: Raw[] = [];
  if (state.responseActive) send.push({ type: "response.cancel" });
  if (state.responseActive || state.playing) send.push({ type: "output_audio_buffer.clear" });
  return interrupt(state, send);
}

export function handleServerEvent(state: LiveState, event: ServerEvent): Step {
  switch (event.type) {
    case "session_updated":
      if (state.openingSent) return { state, send: [], effects: [] };
      return { state: { ...state, openingSent: true }, send: [], effects: [{ kind: "sendOpening" }] };
    case "speech_started":
      // The service cancels its own reply on candidate speech; mirror that locally.
      return state.mode === "auto" ? interrupt(state, []) : { state, send: [], effects: [] };
    case "response_created":
      return { state: { ...state, responseActive: true, audioSeenInResponse: false }, send: [], effects: [] };
    case "response_done":
      return { state: { ...state, responseActive: false }, send: [], effects: [] };
    case "output_started": {
      const effects: LiveEffect[] = [{ kind: "playbackStarted" }];
      if (!state.audioSeenInResponse) effects.unshift({ kind: "firstAudio" });
      return { state: { ...state, playing: true, audioSeenInResponse: true }, send: [], effects };
    }
    case "output_stopped":
      return {
        state: { ...state, playing: false, captionItemId: null },
        send: [],
        effects: [{ kind: "playbackStopped" }],
      };
    case "assistant_text_delta":
    case "assistant_text_done": {
      if (state.interruptedItems.includes(event.itemId)) return { state, send: [], effects: [] };
      const final = event.type === "assistant_text_done";
      return {
        // Over WebRTC the transcript can finish while audio is still playing; keep the item
        // until playback stops so a late interruption still marks it as cut off.
        state: { ...state, captionItemId: final && !state.playing ? null : event.itemId },
        send: [],
        effects: [{ kind: "caption", role: "assistant", itemId: event.itemId, text: event.text, final }],
      };
    }
    case "user_committed":
      // The candidate's turn takes its place before the reply it triggers, because its
      // transcription often completes only after the reply has started.
      return {
        state,
        send: [],
        effects: [{ kind: "caption", role: "user", itemId: event.itemId, text: "", final: false }],
      };
    case "user_transcript":
      return {
        state,
        send: [],
        effects: [{ kind: "caption", role: "user", itemId: event.itemId, text: event.text, final: true }],
      };
    case "error":
      return { state, send: [], effects: [{ kind: "error", message: event.message }] };
    default:
      return { state, send: [], effects: [] };
  }
}

// A typed message interrupts the interviewer, then asks for a spoken reply.
export function typedMessage(state: LiveState, text: string): Step {
  const stopped = stopReply(state);
  return {
    state: stopped.state,
    send: [
      ...stopped.send,
      {
        type: "conversation.item.create",
        item: { type: "message", role: "user", content: [{ type: "input_text", text }] },
      },
      { type: "response.create" },
    ],
    effects: stopped.effects,
  };
}

// Releasing press-to-talk ends the candidate's turn. A tap too short to hold
// speech discards the buffer instead of committing nothing.
export function releasePushToTalk(state: LiveState, heldMs: number): Raw[] {
  if (state.mode !== "push") return [];
  if (heldMs < MIN_PUSH_TO_TALK_MS) return [{ type: "input_audio_buffer.clear" }];
  return [{ type: "input_audio_buffer.commit" }, { type: "response.create" }];
}

// Whether the microphone track may carry audio right now.
export function shouldSendAudio(state: LiveState, pushHeld: boolean): boolean {
  return !state.muted && (state.mode === "auto" || pushHeld);
}

export type LifetimeAction = "none" | "warn" | "end-cap" | "end-idle";

export function lifetimeAction(elapsedMs: number, idleMs: number): LifetimeAction {
  if (elapsedMs >= SESSION_CAP_MS) return "end-cap";
  if (idleMs >= SESSION_IDLE_MS) return "end-idle";
  if (elapsedMs >= SESSION_WARN_MS) return "warn";
  return "none";
}

// Rough audio-only estimate from published per-token rates for the mini model
// (about 600 input and 1200 output audio tokens a minute). Conversation history
// and text are billed on top, so this understates the real charge.
const INPUT_USD_PER_MINUTE = 0.006;
const OUTPUT_USD_PER_MINUTE = 0.024;

export function estimateAudioCostUsd(candidateMs: number, interviewerMs: number): number {
  return (candidateMs / 60000) * INPUT_USD_PER_MINUTE + (interviewerMs / 60000) * OUTPUT_USD_PER_MINUTE;
}

export type HistoryTurn = { role: "user" | "assistant"; text: string };

// The session instructions of a replacement connection: the interviewer's own, then the interview so far.
// Turns with no text are skipped: the service never heard them out.
export function buildResumeInstructions(instructions: string, history: HistoryTurn[]): string {
  const lines = history
    .filter((turn) => turn.text.trim() !== "")
    .map((turn) => `${turn.role === "user" ? "Candidate" : "Interviewer"}: ${turn.text.trim()}`);
  if (lines.length === 0) return instructions;
  return `${instructions}\n\nThe interview so far, before the connection dropped:\n${lines.join("\n")}`;
}

// Keeps the turns of a session in order as caption effects arrive: a delta extends its turn, a final text replaces it.
export function recordTurn(history: (HistoryTurn & { itemId: string })[], effect: Extract<LiveEffect, { kind: "caption" }>) {
  const index = history.findIndex((turn) => turn.itemId === effect.itemId && turn.role === effect.role);
  if (index === -1) return [...history, { itemId: effect.itemId, role: effect.role, text: effect.text }];
  return history.map((turn, i) =>
    i === index ? { ...turn, text: effect.final ? effect.text : turn.text + effect.text } : turn,
  );
}
