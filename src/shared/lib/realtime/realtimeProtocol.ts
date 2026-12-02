// Pure protocol and audio helpers for the OpenAI Realtime live interview.
// No imports on purpose: tests/realtime runs this file directly under Node.

export const REALTIME_SAMPLE_RATE = 24000;
export const REALTIME_VOICE = "marin";
export const CANDIDATE_TRANSCRIPTION_MODEL = "gpt-4o-mini-transcribe";

export type TurnMode = "auto" | "push";

export type ServerEvent =
  | { type: "session_created" }
  | { type: "session_updated" }
  | { type: "speech_started" }
  | { type: "speech_stopped" }
  | { type: "response_created" }
  | { type: "response_done" }
  | { type: "audio_delta"; itemId: string; base64: string }
  | { type: "assistant_text_delta"; itemId: string; text: string }
  | { type: "assistant_text_done"; itemId: string; text: string }
  | { type: "user_transcript"; itemId: string; text: string }
  | { type: "error"; message: string };

type Raw = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// The GA event names are primary; the beta names (response.audio.*) are accepted
// because some deployments still emit them.
export function parseServerEvent(raw: string): ServerEvent | null {
  let data: Raw;
  try {
    data = JSON.parse(raw) as Raw;
  } catch {
    return null;
  }
  switch (data.type) {
    case "session.created":
      return { type: "session_created" };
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
    case "response.output_audio.delta":
    case "response.audio.delta":
      return { type: "audio_delta", itemId: str(data.item_id), base64: str(data.delta) };
    case "response.output_audio_transcript.delta":
    case "response.audio_transcript.delta":
      return { type: "assistant_text_delta", itemId: str(data.item_id), text: str(data.delta) };
    case "response.output_audio_transcript.done":
    case "response.audio_transcript.done":
      return { type: "assistant_text_done", itemId: str(data.item_id), text: str(data.transcript) };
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
  // Low eagerness waits through thinking pauses before treating a turn as finished.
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
          format: { type: "audio/pcm", rate: REALTIME_SAMPLE_RATE },
          transcription: { model: CANDIDATE_TRANSCRIPTION_MODEL },
          turn_detection: turnDetection(mode),
        },
        output: {
          format: { type: "audio/pcm", rate: REALTIME_SAMPLE_RATE },
          voice: REALTIME_VOICE,
        },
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
  audioSeenInResponse: boolean;
  assistantItemId: string | null;
};

export type LiveEffect =
  | { kind: "stopPlayback" }
  | { kind: "playAudio"; base64: string }
  | { kind: "firstAudio" }
  | { kind: "caption"; role: "user" | "assistant"; itemId: string; text: string; final: boolean }
  | { kind: "ready" }
  | { kind: "error"; message: string };

export type Step = { state: LiveState; send: Raw[]; effects: LiveEffect[] };

export function initialLiveState(mode: TurnMode): LiveState {
  return { mode, muted: false, responseActive: false, audioSeenInResponse: false, assistantItemId: null };
}

function truncateMessage(itemId: string, playedMs: number): Raw {
  return {
    type: "conversation.item.truncate",
    item_id: itemId,
    content_index: 0,
    audio_end_ms: Math.max(0, Math.floor(playedMs)),
  };
}

// Stop what the interviewer is saying: silence local playback, cancel an
// in-flight response, and tell the service how much the candidate actually heard.
export function stopReply(state: LiveState, playedMs: number): Step {
  const send: Raw[] = [];
  if (state.responseActive) send.push({ type: "response.cancel" });
  if (state.assistantItemId) send.push(truncateMessage(state.assistantItemId, playedMs));
  const active = state.responseActive || state.assistantItemId !== null;
  return {
    state: { ...state, responseActive: false, assistantItemId: null },
    send,
    effects: active ? [{ kind: "stopPlayback" }] : [],
  };
}

export function handleServerEvent(state: LiveState, event: ServerEvent, playedMs: number): Step {
  switch (event.type) {
    case "session_updated":
      return { state, send: [], effects: [{ kind: "ready" }] };
    case "speech_started": {
      // The service cancels its own response on candidate speech; we only silence
      // local playback and record what was heard.
      if (state.mode !== "auto") return { state, send: [], effects: [] };
      const send = state.assistantItemId ? [truncateMessage(state.assistantItemId, playedMs)] : [];
      return {
        state: { ...state, responseActive: false, assistantItemId: null },
        send,
        effects: [{ kind: "stopPlayback" }],
      };
    }
    case "response_created":
      return { state: { ...state, responseActive: true, audioSeenInResponse: false }, send: [], effects: [] };
    case "response_done":
      return { state: { ...state, responseActive: false }, send: [], effects: [] };
    case "audio_delta": {
      const effects: LiveEffect[] = [];
      if (!state.audioSeenInResponse) effects.push({ kind: "firstAudio" });
      effects.push({ kind: "playAudio", base64: event.base64 });
      return {
        state: { ...state, audioSeenInResponse: true, assistantItemId: event.itemId || state.assistantItemId },
        send: [],
        effects,
      };
    }
    case "assistant_text_delta":
      return {
        state,
        send: [],
        effects: [{ kind: "caption", role: "assistant", itemId: event.itemId, text: event.text, final: false }],
      };
    case "assistant_text_done":
      return {
        state,
        send: [],
        effects: [{ kind: "caption", role: "assistant", itemId: event.itemId, text: event.text, final: true }],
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
export function typedMessage(state: LiveState, text: string, playedMs: number): Step {
  const stopped = stopReply(state, playedMs);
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

// Releasing press-to-talk ends the candidate's turn explicitly.
export function releasePushToTalk(state: LiveState): Raw[] {
  if (state.mode !== "push") return [];
  return [{ type: "input_audio_buffer.commit" }, { type: "response.create" }];
}

export function shouldSendAudio(state: LiveState, pushHeld: boolean): boolean {
  return !state.muted && (state.mode === "auto" || pushHeld);
}

export class PlaybackTimeline {
  private startedAt: number | null = null;
  private endAt = 0;

  // Returns when (in AudioContext seconds) the chunk should start.
  schedule(now: number, durationSec: number): number {
    const start = Math.max(now + 0.02, this.endAt);
    if (this.startedAt === null) this.startedAt = start;
    this.endAt = start + durationSec;
    return start;
  }

  playedMs(now: number): number {
    if (this.startedAt === null) return 0;
    const heard = Math.min(now, this.endAt) - this.startedAt;
    return Math.max(0, Math.round(heard * 1000));
  }

  reset(): void {
    this.startedAt = null;
    this.endAt = 0;
  }
}

export function base64ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const view = new DataView(new ArrayBuffer(binary.length - (binary.length % 2)));
  for (let i = 0; i < view.byteLength; i++) view.setUint8(i, binary.charCodeAt(i));
  const out = new Float32Array(view.byteLength / 2);
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 0x8000;
  return out;
}

export function float32ToPcm16Base64(samples: Float32Array): string {
  const view = new DataView(new ArrayBuffer(samples.length * 2));
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  let binary = "";
  for (let i = 0; i < view.byteLength; i++) binary += String.fromCharCode(view.getUint8(i));
  return btoa(binary);
}

// Microphone worklets deliver 128-sample frames; batching keeps the socket to ~10 messages a second.
export class PcmBatcher {
  private pending: number[] = [];
  private readonly chunkSize: number;

  // Explicit field, not a parameter property: Node's type stripping rejects those.
  constructor(chunkSize: number) {
    this.chunkSize = chunkSize;
  }

  push(samples: Float32Array): Float32Array[] {
    for (let i = 0; i < samples.length; i++) this.pending.push(samples[i]);
    const chunks: Float32Array[] = [];
    while (this.pending.length >= this.chunkSize) {
      chunks.push(Float32Array.from(this.pending.splice(0, this.chunkSize)));
    }
    return chunks;
  }
}
