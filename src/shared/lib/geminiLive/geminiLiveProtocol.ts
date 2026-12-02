// Pure protocol helpers for the Gemini Live interview (WebSocket, JSON messages).
// No imports on purpose: tests/geminiLive runs this file directly under Node.

export const GEMINI_LIVE_MODEL = "gemini-3.8-live";
export const GEMINI_LIVE_VOICE = "Kore";
export const GEMINI_LIVE_SOCKET_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

export const INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;
export const INPUT_AUDIO_MIME = `audio/pcm;rate=${INPUT_SAMPLE_RATE}`;

// The connection lasts about 10 minutes and an audio session 15 without compression. Compression
// removes the session limit; resumption carries the conversation across each new connection.
export const COMPRESSION_TRIGGER_TOKENS = 100_000;
export const COMPRESSION_TARGET_TOKENS = 50_000;

// A tap shorter than this holds too little speech to be an answer.
export const MIN_PUSH_TO_TALK_MS = 400;
export const PUSH_TO_TALK_TAIL_MS = 250;

type Raw = Record<string, unknown>;

export function buildSetup(instructions: string, resumeHandle: string | null): Raw {
  return {
    setup: {
      model: `models/${GEMINI_LIVE_MODEL}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: GEMINI_LIVE_VOICE } } },
      },
      systemInstruction: { parts: [{ text: instructions }] },
      // Low end-of-speech sensitivity gives thinking pauses room; the candidate may still interrupt the reply.
      realtimeInputConfig: {
        automaticActivityDetection: { endOfSpeechSensitivity: "END_SENSITIVITY_LOW", silenceDurationMs: 1500 },
        activityHandling: "START_OF_ACTIVITY_INTERRUPTS",
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: {
        triggerTokens: COMPRESSION_TRIGGER_TOKENS,
        slidingWindow: { targetTokens: COMPRESSION_TARGET_TOKENS },
      },
      sessionResumption: resumeHandle ? { handle: resumeHandle } : {},
    },
  };
}

export function audioMessage(base64Pcm: string): Raw {
  return { realtimeInput: { audio: { data: base64Pcm, mimeType: INPUT_AUDIO_MIME } } };
}

// Tells the service the microphone stream paused, so it flushes cached audio and can answer.
export const AUDIO_STREAM_END: Raw = { realtimeInput: { audioStreamEnd: true } };

// A client turn also interrupts whatever the interviewer is saying.
export function userTurnMessage(text: string): Raw {
  return { clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: true } };
}

export type GeminiEvent =
  | { type: "setup_complete" }
  | { type: "candidate_speech"; speaking: boolean }
  | { type: "input_text"; text: string }
  | { type: "output_text"; text: string }
  | { type: "audio"; data: string }
  | { type: "interrupted" }
  | { type: "generation_complete" }
  | { type: "turn_complete" }
  | { type: "resumption"; handle: string }
  | { type: "go_away"; timeLeftMs: number };

function obj(value: unknown): Raw | undefined {
  return typeof value === "object" && value !== null ? (value as Raw) : undefined;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// "12.5s" or "3s" as the service writes durations.
function durationMs(value: unknown): number {
  const seconds = parseFloat(str(value));
  return Number.isFinite(seconds) ? Math.round(seconds * 1000) : 0;
}

// One message can carry several things; they come back in the order the service means them:
// what the candidate said, then reply audio and its words, then how the turn ended.
export function parseServerMessage(raw: string): GeminiEvent[] {
  let data: Raw | undefined;
  try {
    data = obj(JSON.parse(raw));
  } catch {
    return [];
  }
  if (!data) return [];
  const events: GeminiEvent[] = [];
  if (data.setupComplete !== undefined) events.push({ type: "setup_complete" });

  const content = obj(data.serverContent);
  if (content) {
    const input = str(obj(content.inputTranscription)?.text);
    if (input) events.push({ type: "input_text", text: input });
    const parts = obj(content.modelTurn)?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        const inline = obj(obj(part)?.inlineData);
        if (inline && str(inline.mimeType).startsWith("audio/") && str(inline.data)) {
          events.push({ type: "audio", data: str(inline.data) });
        }
      }
    }
    const output = str(obj(content.outputTranscription)?.text);
    if (output) events.push({ type: "output_text", text: output });
    if (content.interrupted === true) events.push({ type: "interrupted" });
    if (content.generationComplete === true) events.push({ type: "generation_complete" });
    if (content.turnComplete === true) events.push({ type: "turn_complete" });
  }

  const voice = obj(data.voiceActivity);
  if (voice) {
    if (voice.type === "ACTIVITY_START") events.push({ type: "candidate_speech", speaking: true });
    if (voice.type === "ACTIVITY_END") events.push({ type: "candidate_speech", speaking: false });
  }

  const update = obj(data.sessionResumptionUpdate);
  if (update && update.resumable === true && str(update.newHandle)) {
    events.push({ type: "resumption", handle: str(update.newHandle) });
  }
  const goAway = obj(data.goAway);
  if (goAway) events.push({ type: "go_away", timeLeftMs: durationMs(goAway.timeLeft) });
  return events;
}

export type GeminiState = {
  openingSent: boolean;
  turn: number;
  userItem: string | null;
  userText: string;
  assistantItem: string | null;
  assistantText: string;
  // Reply audio is dropped from Stop reply until the service ends that turn: the service has no cancel.
  discardAudio: boolean;
  resumeHandle: string | null;
};

export type GeminiEffect =
  | { kind: "sendOpening" }
  | { kind: "playAudio"; data: string }
  | { kind: "flushAudio" }
  | { kind: "candidateSpeaking"; speaking: boolean }
  | { kind: "markInterrupted"; itemId: string }
  | { kind: "caption"; role: "user" | "assistant"; itemId: string; text: string; final: boolean }
  | { kind: "goAway"; timeLeftMs: number };

export type GeminiStep = { state: GeminiState; effects: GeminiEffect[] };

export function initialGeminiState(): GeminiState {
  return {
    openingSent: false,
    turn: 0,
    userItem: null,
    userText: "",
    assistantItem: null,
    assistantText: "",
    discardAudio: false,
    resumeHandle: null,
  };
}

function finishUser(state: GeminiState): GeminiStep {
  if (!state.userItem) return { state, effects: [] };
  const effects: GeminiEffect[] = [];
  if (state.userText) {
    effects.push({ kind: "caption", role: "user", itemId: state.userItem, text: state.userText, final: true });
  }
  return { state: { ...state, userItem: null, userText: "" }, effects };
}

function finishAssistant(state: GeminiState): GeminiStep {
  if (!state.assistantItem) return { state, effects: [] };
  const effects: GeminiEffect[] = [];
  if (state.assistantText) {
    effects.push({
      kind: "caption",
      role: "assistant",
      itemId: state.assistantItem,
      text: state.assistantText,
      final: true,
    });
  }
  return { state: { ...state, assistantItem: null, assistantText: "" }, effects };
}

// Flush the queued reply audio and mark the caption as cut off. The service reports the words it
// had generated, which can run ahead of what was heard.
export function cutOffReply(state: GeminiState): GeminiStep {
  const effects: GeminiEffect[] = [{ kind: "flushAudio" }];
  if (state.assistantItem) {
    effects.push({ kind: "markInterrupted", itemId: state.assistantItem });
  }
  return { state: { ...state, assistantItem: null, assistantText: "" }, effects };
}

export function stopReply(state: GeminiState): GeminiStep {
  const cut = cutOffReply(state);
  return { state: { ...cut.state, discardAudio: true }, effects: cut.effects };
}

export function handleGeminiEvent(state: GeminiState, event: GeminiEvent): GeminiStep {
  switch (event.type) {
    case "setup_complete":
      return state.openingSent
        ? { state, effects: [] }
        : { state: { ...state, openingSent: true }, effects: [{ kind: "sendOpening" }] };

    case "candidate_speech":
      return { state, effects: [{ kind: "candidateSpeaking", speaking: event.speaking }] };

    case "input_text": {
      const turn = state.userItem ? state.turn : state.turn + 1;
      const userItem = state.userItem ?? `user-${turn}`;
      const userText = state.userText + event.text;
      return {
        state: { ...state, turn, userItem, userText },
        effects: [{ kind: "caption", role: "user", itemId: userItem, text: event.text, final: false }],
      };
    }

    // The candidate's turn ends where the reply begins, whatever order the two transcripts arrive in.
    case "audio": {
      if (state.discardAudio) return { state, effects: [] };
      const started = finishUser(state);
      return { state: started.state, effects: [...started.effects, { kind: "playAudio", data: event.data }] };
    }

    case "output_text": {
      if (state.discardAudio) return { state, effects: [] };
      const started = finishUser(state);
      let next = started.state;
      const turn = next.assistantItem ? next.turn : next.turn + 1;
      const assistantItem = next.assistantItem ?? `assistant-${turn}`;
      next = { ...next, turn, assistantItem, assistantText: next.assistantText + event.text };
      return {
        state: next,
        effects: [
          ...started.effects,
          { kind: "caption", role: "assistant", itemId: assistantItem, text: event.text, final: false },
        ],
      };
    }

    case "interrupted": {
      const user = finishUser(state);
      const cut = cutOffReply(user.state);
      return { state: { ...cut.state, discardAudio: false }, effects: [...user.effects, ...cut.effects] };
    }

    case "generation_complete":
      return { state, effects: [] };

    case "turn_complete": {
      const user = finishUser(state);
      const reply = finishAssistant(user.state);
      return { state: { ...reply.state, discardAudio: false }, effects: [...user.effects, ...reply.effects] };
    }

    case "resumption":
      return { state: { ...state, resumeHandle: event.handle }, effects: [] };

    case "go_away":
      return { state, effects: [{ kind: "goAway", timeLeftMs: event.timeLeftMs }] };
  }
}

export function floatToPcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff), true);
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function pcm16Base64ToFloat(base64: string): Float32Array {
  const binary = atob(base64);
  const count = Math.floor(binary.length / 2);
  const view = new DataView(new ArrayBuffer(count * 2));
  for (let i = 0; i < count * 2; i++) view.setUint8(i, binary.charCodeAt(i));
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = view.getInt16(i * 2, true) / 0x8000;
  return out;
}
