import {
  PcmBatcher,
  PlaybackTimeline,
  REALTIME_SAMPLE_RATE,
  base64ToFloat32,
  buildSessionUpdate,
  buildTurnModeUpdate,
  float32ToPcm16Base64,
  handleServerEvent,
  initialLiveState,
  parseServerEvent,
  releasePushToTalk,
  shouldSendAudio,
  stopReply,
  typedMessage,
  type LiveEffect,
  type LiveState,
  type Step,
  type TurnMode,
} from "./realtimeProtocol";

const REALTIME_URL = "wss://api.openai.com/v1/realtime";
const CHUNK_SAMPLES = REALTIME_SAMPLE_RATE / 10;

// Only a dev build may redirect the socket; a packaged app always talks to OpenAI.
function realtimeEndpoint(model: string): string {
  const override = import.meta.env.DEV ? (import.meta.env.VITE_OPENAI_REALTIME_URL as string | undefined) : undefined;
  return `${override || REALTIME_URL}?model=${encodeURIComponent(model)}`;
}

const MIC_WORKLET = `
class LiveMicProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) this.port.postMessage(channel.slice());
    return true;
  }
}
registerProcessor("live-mic-processor", LiveMicProcessor);
`;

export type CaptionEffect = Extract<LiveEffect, { kind: "caption" }>;

export type RealtimeCallbacks = {
  onCaption: (caption: CaptionEffect) => void;
  onInterviewerSpeaking: (speaking: boolean) => void;
  onCandidateSpeaking: (speaking: boolean) => void;
  onFirstAudio: (millisAfterTurnEnd: number) => void;
  // A service error after the session is up; the session keeps running.
  onNotice: (message: string) => void;
  // Called once when the session ends for any reason; error is set when it was not the candidate's choice.
  onClosed: (error?: string) => void;
};

export type RealtimeOptions = {
  apiKey: string;
  model: string;
  instructions: string;
  openingInstruction: string;
  mode: TurnMode;
};

export class RealtimeSession {
  private ws: WebSocket | null = null;
  private state: LiveState;
  private playbackCtx: AudioContext | null = null;
  private micCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micNodes: AudioNode[] = [];
  private timeline = new PlaybackTimeline();
  private sources = new Set<AudioBufferSourceNode>();
  private pushHeld = false;
  private closed = false;
  private turnEndedAt: number | null = null;
  private resolveReady: (() => void) | null = null;
  private rejectReady: ((error: Error) => void) | null = null;

  constructor(
    private readonly options: RealtimeOptions,
    private readonly callbacks: RealtimeCallbacks,
  ) {
    this.state = initialLiveState(options.mode);
  }

  // Resolves once the service accepted the session settings and the microphone is open.
  start(): Promise<void> {
    // Created here, inside the click that granted consent, so playback is allowed to start.
    this.playbackCtx = new AudioContext();
    return new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
      const ws = new WebSocket(realtimeEndpoint(this.options.model), [
        "realtime",
        `openai-insecure-api-key.${this.options.apiKey}`,
      ]);
      this.ws = ws;
      ws.onmessage = (event) => this.onMessage(String(event.data));
      ws.onerror = () => this.fail("Could not reach OpenAI Realtime. Check the API key and your connection.");
      ws.onclose = () => this.fail("The live connection closed.");
    });
  }

  setMuted(muted: boolean): void {
    this.state = { ...this.state, muted };
    this.micStream?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
  }

  setMode(mode: TurnMode): void {
    if (mode === this.state.mode) return;
    this.state = { ...this.state, mode };
    this.pushHeld = false;
    this.send(buildTurnModeUpdate(mode));
  }

  pushToTalkStart(): void {
    if (this.state.mode !== "push" || this.pushHeld) return;
    this.apply(stopReply(this.state, this.playedMs()));
    this.send({ type: "input_audio_buffer.clear" });
    this.pushHeld = true;
  }

  pushToTalkEnd(): void {
    if (!this.pushHeld) return;
    this.pushHeld = false;
    this.turnEndedAt = performance.now();
    for (const message of releasePushToTalk(this.state)) this.send(message);
  }

  stopReply(): void {
    this.apply(stopReply(this.state, this.playedMs()));
  }

  sendText(text: string): void {
    this.turnEndedAt = performance.now();
    this.apply(typedMessage(this.state, text, this.playedMs()));
    this.callbacks.onCaption({ kind: "caption", role: "user", itemId: `typed-${Date.now()}`, text, final: true });
  }

  end(): void {
    this.finish();
  }

  private playedMs(): number {
    return this.playbackCtx ? this.timeline.playedMs(this.playbackCtx.currentTime) : 0;
  }

  private send(message: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  private onMessage(raw: string): void {
    const event = parseServerEvent(raw);
    if (!event || this.closed) return;
    if (event.type === "session_created") {
      this.send(buildSessionUpdate(this.options.instructions, this.options.mode));
      return;
    }
    if (event.type === "speech_started") this.callbacks.onCandidateSpeaking(true);
    if (event.type === "speech_stopped") {
      this.turnEndedAt = performance.now();
      this.callbacks.onCandidateSpeaking(false);
    }
    this.apply(handleServerEvent(this.state, event, this.playedMs()));
  }

  private apply(step: Step): void {
    this.state = step.state;
    for (const message of step.send) this.send(message);
    for (const effect of step.effects) this.runEffect(effect);
  }

  private runEffect(effect: LiveEffect): void {
    switch (effect.kind) {
      case "ready":
        void this.openMicrophone();
        break;
      case "stopPlayback":
        this.stopPlayback();
        break;
      case "playAudio":
        this.play(effect.base64);
        break;
      case "firstAudio":
        if (this.turnEndedAt !== null) this.callbacks.onFirstAudio(Math.round(performance.now() - this.turnEndedAt));
        this.turnEndedAt = null;
        break;
      case "caption":
        this.callbacks.onCaption(effect);
        break;
      case "error":
        if (this.resolveReady) this.fail(effect.message);
        else this.callbacks.onNotice(effect.message);
        break;
    }
  }

  private play(base64: string): void {
    const ctx = this.playbackCtx;
    if (!ctx) return;
    const samples = base64ToFloat32(base64);
    if (samples.length === 0) return;
    const buffer = ctx.createBuffer(1, samples.length, REALTIME_SAMPLE_RATE);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      this.sources.delete(source);
      if (this.sources.size === 0) this.callbacks.onInterviewerSpeaking(false);
    };
    if (this.sources.size === 0) this.callbacks.onInterviewerSpeaking(true);
    this.sources.add(source);
    source.start(this.timeline.schedule(ctx.currentTime, buffer.duration));
  }

  private stopPlayback(): void {
    const stopping = [...this.sources];
    this.sources.clear();
    for (const source of stopping) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Already ended.
      }
    }
    this.timeline.reset();
    this.callbacks.onInterviewerSpeaking(false);
  }

  private async openMicrophone(): Promise<void> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      if (this.closed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.micStream = stream;
      const ctx = new AudioContext({ sampleRate: REALTIME_SAMPLE_RATE });
      this.micCtx = ctx;
      const url = URL.createObjectURL(new Blob([MIC_WORKLET], { type: "application/javascript" }));
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      if (this.closed) return;
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, "live-mic-processor");
      const batcher = new PcmBatcher(CHUNK_SAMPLES);
      node.port.onmessage = (event: MessageEvent<Float32Array>) => {
        for (const chunk of batcher.push(event.data)) {
          if (shouldSendAudio(this.state, this.pushHeld)) {
            this.send({ type: "input_audio_buffer.append", audio: float32ToPcm16Base64(chunk) });
          }
        }
      };
      source.connect(node);
      this.micNodes = [source, node];
      this.turnEndedAt = performance.now();
      this.send({ type: "response.create", response: { instructions: this.options.openingInstruction } });
      this.resolveReady?.();
      this.resolveReady = null;
      this.rejectReady = null;
    } catch (err) {
      this.fail(err instanceof Error && err.name === "NotAllowedError"
        ? "Microphone access was denied."
        : "Could not open the microphone.");
    }
  }

  private fail(message: string): void {
    this.finish(message);
  }

  private finish(error?: string): void {
    if (this.closed) return;
    this.closed = true;
    this.stopPlayback();
    this.micNodes.forEach((node) => node.disconnect());
    this.micNodes = [];
    this.micStream?.getTracks().forEach((track) => track.stop());
    this.micStream = null;
    void this.micCtx?.close();
    void this.playbackCtx?.close();
    this.micCtx = null;
    this.playbackCtx = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      ws.close();
    }
    if (error) this.rejectReady?.(new Error(error));
    this.resolveReady = null;
    this.rejectReady = null;
    this.callbacks.onClosed(error);
  }
}
