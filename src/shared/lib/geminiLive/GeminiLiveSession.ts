import type { RealtimeCallbacks } from "../realtime/RealtimeSession";
import type { TurnMode } from "../realtime/realtimeProtocol";
import {
  AUDIO_STREAM_END,
  GEMINI_LIVE_SOCKET_URL,
  INPUT_SAMPLE_RATE,
  MIN_PUSH_TO_TALK_MS,
  OUTPUT_SAMPLE_RATE,
  PUSH_TO_TALK_TAIL_MS,
  audioMessage,
  buildSetup,
  cutOffReply,
  floatToPcm16Base64,
  handleGeminiEvent,
  initialGeminiState,
  parseServerMessage,
  pcm16Base64ToFloat,
  stopReply,
  userTurnMessage,
  type GeminiEffect,
  type GeminiState,
  type GeminiStep,
} from "./geminiLiveProtocol";

export type GeminiLiveOptions = {
  instructions: string;
  openingInstruction: string;
  mode: TurnMode;
};

const MAX_RECONNECTS = 3;
// A start that has not produced a live session by then is given up, whatever step is stuck.
const START_LIMIT_MS = 15_000;
// One token request that never answers must not hold the session; the main process sets no limit of its own.
const TOKEN_ATTEMPT_LIMIT_MS = 6_000;
const TOKEN_BACKOFF_MS = [500, 1_500];
// After a turn is sent the service answers with captions or audio. This long with nothing at all means
// the link is dead even though the socket still looks open.
const SILENT_LINK_MS = 20_000;

// Posts the microphone in 80 ms blocks; the audio context itself runs at the rate the service wants.
const CAPTURE_WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.buffer = new Float32Array(${INPUT_SAMPLE_RATE * 0.08}); this.filled = 0; }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    let read = 0;
    while (read < channel.length) {
      const take = Math.min(channel.length - read, this.buffer.length - this.filled);
      this.buffer.set(channel.subarray(read, read + take), this.filled);
      this.filled += take;
      read += take;
      if (this.filled === this.buffer.length) {
        this.port.postMessage(this.buffer.slice());
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor("capture", Capture);
`;

// Microphone and reply audio travel as raw audio over a WebSocket. The Gemini key never reaches
// this connection: the main process mints a one-use token (window.liveAPI.geminiToken) for each one.
export class GeminiLiveSession {
  private state: GeminiState = initialGeminiState();
  private socket: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private captureContext: AudioContext | null = null;
  private playContext: AudioContext | null = null;
  private playing = new Set<AudioBufferSourceNode>();
  private nextPlayAt = 0;
  private mode: TurnMode;
  private muted = false;
  private pushHeld = false;
  private pushStartedAt = 0;
  private pushReleaseTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private reconnects = 0;
  private turnEndedAt: number | null = null;
  private interviewerSpeaking = false;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private resolveReady: (() => void) | null = null;
  private rejectReady: ((error: Error) => void) | null = null;
  private readonly options: GeminiLiveOptions;
  private readonly callbacks: RealtimeCallbacks;
  // A typed line cut off a reply: its leftover audio is not the reply to the new line.
  private staleUntilInterrupt = false;
  // Audio or words have arrived since the service's last end of turn or interruption.
  private turnOpen = false;

  constructor(options: GeminiLiveOptions, callbacks: RealtimeCallbacks) {
    this.options = options;
    this.callbacks = callbacks;
    this.mode = options.mode;
  }

  start(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
      this.startTimer = setTimeout(
        () => this.fail("Could not start the live connection in time. Check your connection and try again."),
        START_LIMIT_MS,
      );
      void this.connect();
    });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.send(AUDIO_STREAM_END);
  }

  setMode(mode: TurnMode): void {
    if (mode === this.mode) return;
    this.cancelPushRelease();
    this.pushHeld = false;
    this.mode = mode;
    this.send(AUDIO_STREAM_END);
  }

  pushToTalkStart(): void {
    if (this.mode !== "push" || this.pushHeld) return;
    this.cancelPushRelease();
    if (this.interviewerSpeaking) this.callbacks.onCutIn();
    this.apply(stopReply(this.state));
    this.pushHeld = true;
    this.pushStartedAt = performance.now();
  }

  pushToTalkEnd(): void {
    if (!this.pushHeld) return;
    const heldMs = performance.now() - this.pushStartedAt;
    this.pushHeld = false;
    // Keep the microphone open briefly so the end of the answer is not clipped.
    this.pushReleaseTimer = setTimeout(() => {
      this.pushReleaseTimer = null;
      if (heldMs >= MIN_PUSH_TO_TALK_MS) {
        this.turnEndedAt = performance.now();
        if (this.send(AUDIO_STREAM_END)) {
          this.watchForSilence();
          this.callbacks.onTurnSubmitted();
        }
      }
    }, PUSH_TO_TALK_TAIL_MS);
  }

  stopReply(): void {
    this.apply(stopReply(this.state));
  }

  sendText(text: string): void {
    this.turnEndedAt = performance.now();
    // While the service's turn is still open it will interrupt, and packets sent before that notice can still
    // arrive; they are neither the reply to this line nor a spoken cut-in. After its turn ended it has nothing
    // to interrupt and sends no notice, so marking would hide the whole reply to this line.
    // Kept across successive lines: the first one already reset the playback and the caption.
    this.staleUntilInterrupt =
      this.staleUntilInterrupt || (this.turnOpen && (this.interviewerSpeaking || this.state.assistantItem !== null));
    // The service interrupts its own reply on a client turn; flush what is already queued here.
    this.apply(cutOffReply(this.state));
    if (this.send(userTurnMessage(text))) {
      this.watchForSilence();
      this.callbacks.onTurnSubmitted();
    }
    this.callbacks.onCaption({ kind: "caption", role: "user", itemId: `typed-${Date.now()}`, text, final: true });
  }

  end(): void {
    this.finish();
  }

  private cancelPushRelease(): void {
    if (this.pushReleaseTimer) clearTimeout(this.pushReleaseTimer);
    this.pushReleaseTimer = null;
  }

  private micOpen(): boolean {
    if (this.muted) return false;
    return this.mode === "auto" || this.pushHeld || this.pushReleaseTimer !== null;
  }

  private send(message: Record<string, unknown>): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  private async connect(): Promise<void> {
    try {
      if (!this.stream) await this.openAudio();
      if (this.closed) return;
      await this.openSocket();
    } catch (err) {
      this.fail(
        err instanceof Error && err.name === "NotAllowedError"
          ? "Microphone access was denied."
          : "Could not start the live connection.",
      );
    }
  }

  private async openAudio(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    if (this.closed) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;

    const capture = new AudioContext({ sampleRate: INPUT_SAMPLE_RATE });
    this.captureContext = capture;
    const workletUrl = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: "text/javascript" }));
    try {
      await capture.audioWorklet.addModule(workletUrl);
    } finally {
      URL.revokeObjectURL(workletUrl);
    }
    const node = new AudioWorkletNode(capture, "capture");
    node.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (this.micOpen()) this.send(audioMessage(floatToPcm16Base64(event.data)));
    };
    capture.createMediaStreamSource(stream).connect(node);

    this.playContext = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
  }

  private async openSocket(): Promise<void> {
    const minted = await this.mintToken();
    if (this.closed) return;
    if (!minted.ok) {
      this.fail(minted.error);
      return;
    }
    const socket = new WebSocket(`${GEMINI_LIVE_SOCKET_URL}?access_token=${encodeURIComponent(minted.token)}`);
    this.socket = socket;
    socket.onopen = () => {
      this.send(buildSetup(this.options.instructions, this.state.resumeHandle));
    };
    socket.onmessage = (event) => void this.onMessage(event.data);
    socket.onclose = () => this.onSocketClosed(socket);
    socket.onerror = () => undefined; // onclose follows and carries the handling
  }

  // A failed request that another attempt can clear is retried after a short wait, so one blip does not end a
  // session. Answers that will not change, such as a rejected key, end it at once.
  private async mintToken(): Promise<Awaited<ReturnType<typeof window.liveAPI.geminiToken>>> {
    for (let attempt = 0; ; attempt += 1) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const answer = await Promise.race([
        window.liveAPI.geminiToken().catch(() => ({ ok: false as const, error: "Could not reach Google. Check your connection.", retryable: true as const })),
        new Promise<{ ok: false; error: string; retryable: true }>((resolve) => {
          timer = setTimeout(
            () => resolve({ ok: false, error: "Google did not answer. Check your connection.", retryable: true }),
            TOKEN_ATTEMPT_LIMIT_MS,
          );
        }),
      ]);
      clearTimeout(timer);
      if (answer.ok || !answer.retryable || attempt >= TOKEN_BACKOFF_MS.length || this.closed) return answer;
      await new Promise((resolve) => setTimeout(resolve, TOKEN_BACKOFF_MS[attempt]));
      if (this.closed) return answer;
    }
  }

  private clearStartTimer(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
  }

  private watchForSilence(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    const socket = this.socket;
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = null;
      if (this.closed || !socket || this.socket !== socket) return;
      // Handled like a drop: reconnect from the saved handle if there is one, otherwise end.
      socket.onclose = null;
      socket.onmessage = null;
      socket.close();
      this.onSocketClosed(socket);
    }, SILENT_LINK_MS);
  }

  private onSocketClosed(socket: WebSocket): void {
    if (this.closed || this.socket !== socket) return;
    this.socket = null;
    // Each connection lasts about 10 minutes: carry on from the last resumption handle on a new one.
    if (this.state.resumeHandle && this.reconnects < MAX_RECONNECTS) {
      this.reconnects += 1;
      this.callbacks.onNotice("Reconnecting the live connection…");
      void this.openSocket().catch(() => this.fail("The live connection closed."));
      return;
    }
    this.fail("The live connection closed.");
  }

  private async onMessage(data: unknown): Promise<void> {
    const text = typeof data === "string" ? data : data instanceof Blob ? await data.text() : "";
    if (this.closed) return;
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
    for (const event of parseServerMessage(text)) {
      if (event.type === "setup_complete" && this.reconnects > 0) {
        this.reconnects = 0;
        this.callbacks.onNotice("");
      }
      // The service interrupts when the candidate speaks over audio that is playing. After a typed line sent
      // during an open turn the notice answers that line, not speech, and packets sent before it may still
      // arrive and play, so staleUntilInterrupt keeps both out of the spoken cut-in and the reply cue.
      if (event.type === "interrupted" && this.interviewerSpeaking && !this.staleUntilInterrupt) this.callbacks.onCutIn();
      if (event.type === "interrupted" || event.type === "turn_complete") {
        this.staleUntilInterrupt = false;
        this.turnOpen = false;
      } else if (event.type === "audio" || event.type === "output_text") {
        this.turnOpen = true;
      }
      this.apply(handleGeminiEvent(this.state, event));
    }
  }

  private apply(step: GeminiStep): void {
    this.state = step.state;
    for (const effect of step.effects) this.runEffect(effect);
  }

  private runEffect(effect: GeminiEffect): void {
    switch (effect.kind) {
      case "sendOpening":
        this.turnEndedAt = performance.now();
        this.send(userTurnMessage(this.options.openingInstruction));
        this.watchForSilence();
        this.clearStartTimer();
        this.resolveReady?.();
        this.resolveReady = null;
        this.rejectReady = null;
        break;
      case "playAudio":
        this.play(effect.data);
        break;
      case "flushAudio":
        this.flushAudio();
        break;
      case "candidateSpeaking":
        this.callbacks.onCandidateSpeaking(effect.speaking);
        if (!effect.speaking) {
          this.turnEndedAt = performance.now();
          if (this.mode === "auto") {
            this.watchForSilence();
            this.callbacks.onTurnSubmitted();
          }
        }
        break;
      case "markInterrupted":
        this.callbacks.onCaptionInterrupted(effect.itemId);
        break;
      case "caption":
        this.callbacks.onCaption(effect);
        break;
      case "goAway":
        this.callbacks.onNotice("Google is renewing the live connection.");
        break;
    }
  }

  private setInterviewerSpeaking(speaking: boolean): void {
    if (speaking === this.interviewerSpeaking) return;
    this.interviewerSpeaking = speaking;
    this.callbacks.onInterviewerSpeaking(speaking);
  }

  private play(base64: string): void {
    const context = this.playContext;
    if (!context) return;
    const samples = pcm16Base64ToFloat(base64);
    if (samples.length === 0) return;
    const buffer = context.createBuffer(1, samples.length, OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const startAt = Math.max(context.currentTime, this.nextPlayAt);
    if (!this.interviewerSpeaking && this.turnEndedAt !== null) {
      this.callbacks.onFirstAudio(Math.round(performance.now() - this.turnEndedAt));
      this.turnEndedAt = null;
    }
    source.start(startAt);
    this.nextPlayAt = startAt + buffer.duration;
    this.playing.add(source);
    this.setInterviewerSpeaking(true);
    if (!this.staleUntilInterrupt) this.callbacks.onReplyStarted();
    source.onended = () => {
      this.playing.delete(source);
      if (this.playing.size === 0) this.setInterviewerSpeaking(false);
    };
  }

  // Audio the service already sent would otherwise play out after an interruption.
  private flushAudio(): void {
    for (const source of this.playing) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // already finished
      }
    }
    this.playing.clear();
    this.nextPlayAt = 0;
    this.setInterviewerSpeaking(false);
  }

  private fail(message: string): void {
    this.finish(message);
  }

  private finish(error?: string): void {
    if (this.closed) return;
    this.closed = true;
    this.clearStartTimer();
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
    this.cancelPushRelease();
    this.flushAudio();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    void this.captureContext?.close();
    void this.playContext?.close();
    this.captureContext = null;
    this.playContext = null;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      socket.close();
    }
    if (error) this.rejectReady?.(new Error(error));
    this.resolveReady = null;
    this.rejectReady = null;
    this.callbacks.onClosed(error);
  }
}
