import {
  DISCONNECT_GRACE_MS,
  MAX_RECONNECTS,
  RECONNECT_DELAY_MS,
  PUSH_TO_TALK_TAIL_MS,
  START_TIMEOUT_MS,
  buildResumeInstructions,
  buildSessionUpdate,
  buildTurnModeUpdate,
  handleServerEvent,
  initialLiveState,
  parseServerEvent,
  recordTurn,
  releasePushToTalk,
  shouldSendAudio,
  stopReply,
  typedMessage,
  type HistoryTurn,
  type LiveEffect,
  type LiveState,
  type Step,
  type TurnMode,
} from "./realtimeProtocol";

export type CaptionEffect = Extract<LiveEffect, { kind: "caption" }>;

export type RealtimeCallbacks = {
  onCaption: (caption: CaptionEffect) => void;
  onCaptionInterrupted: (itemId: string) => void;
  onInterviewerSpeaking: (speaking: boolean) => void;
  onCandidateSpeaking: (speaking: boolean) => void;
  // The session sent or queued a turn for a reply, or speech detection reported the end of one: spoken,
  // pushed or typed. The service may not have accepted it yet.
  onTurnSubmitted: () => void;
  // Audio of the reply to the current turn began playing.
  onReplyStarted: () => void;
  // The candidate cut off reply audio that was playing.
  onCutIn: () => void;
  onFirstAudio: (millisAfterTurnEnd: number) => void;
  // A service error or a reconnect after the session is up; the session keeps running. An empty message clears it.
  onNotice: (message: string) => void;
  // Called once when the session ends for any reason; error is set when it was not the candidate's choice.
  onClosed: (error?: string) => void;
};

export type RealtimeOptions = {
  model: string;
  instructions: string;
  openingInstruction: string;
  // Asks the interviewer to carry on when a dropped connection is replaced; the earlier turns ride in its instructions.
  resumeInstruction: string;
  mode: TurnMode;
};

// Microphone and reply audio travel over WebRTC, which brings the browser's echo
// cancellation to the reply audio too. The OpenAI key never reaches this window:
// the main process exchanges the connection offer (window.liveAPI.signal).
export class RealtimeSession {
  private state: LiveState;
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private stream: MediaStream | null = null;
  private replyAudio: HTMLAudioElement | null = null;
  private pushHeld = false;
  private pushStartedAt = 0;
  private pushReleaseTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private turnEndedAt: number | null = null;
  // Bumped for every connection; a callback of an abandoned one sees an older number and does nothing.
  private attempt = 0;
  private reconnects = 0;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private graceTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private history: (HistoryTurn & { itemId: string })[] = [];
  private resolveReady: (() => void) | null = null;
  private rejectReady: ((error: Error) => void) | null = null;
  private readonly options: RealtimeOptions;
  private readonly callbacks: RealtimeCallbacks;

  constructor(options: RealtimeOptions, callbacks: RealtimeCallbacks) {
    this.options = options;
    this.callbacks = callbacks;
    this.state = initialLiveState(options.mode);
  }

  // Resolves once the data channel is open and the opening has been requested.
  start(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
      void this.connect();
    });
  }

  setMuted(muted: boolean): void {
    this.state = { ...this.state, muted };
    this.applyMicrophone();
  }

  setMode(mode: TurnMode): void {
    if (mode === this.state.mode) return;
    this.cancelPushRelease();
    this.pushHeld = false;
    this.state = { ...this.state, mode };
    this.applyMicrophone();
    this.send(buildTurnModeUpdate(mode));
  }

  pushToTalkStart(): void {
    if (this.state.mode !== "push" || this.pushHeld) return;
    this.cancelPushRelease();
    if (this.state.playing) this.callbacks.onCutIn();
    this.markStaleIfReplying();
    this.apply(stopReply(this.state));
    this.send({ type: "input_audio_buffer.clear" });
    this.pushHeld = true;
    this.pushStartedAt = performance.now();
    this.applyMicrophone();
  }

  pushToTalkEnd(): void {
    if (!this.pushHeld) return;
    const heldMs = performance.now() - this.pushStartedAt;
    this.pushHeld = false;
    // Keep the microphone open briefly so the end of the answer is not clipped.
    this.pushReleaseTimer = setTimeout(() => {
      this.pushReleaseTimer = null;
      this.applyMicrophone();
      this.turnEndedAt = performance.now();
      const messages = releasePushToTalk(this.state, heldMs);
      const delivered = messages.map((message) => this.send(message)).every(Boolean);
      if (delivered && messages.some((message) => message.type === "response.create")) this.callbacks.onTurnSubmitted();
    }, PUSH_TO_TALK_TAIL_MS);
  }

  stopReply(): void {
    this.markStaleIfReplying();
    this.apply(stopReply(this.state));
  }

  sendText(text: string): void {
    this.turnEndedAt = performance.now();
    const open = this.channel?.readyState === "open";
    this.markStaleIfReplying();
    this.apply(typedMessage(this.state, text));
    if (open) this.callbacks.onTurnSubmitted();
    const caption: CaptionEffect = { kind: "caption", role: "user", itemId: `typed-${Date.now()}`, text, final: true };
    this.history = recordTurn(this.history, caption);
    this.callbacks.onCaption(caption);
  }

  end(): void {
    this.finish();
  }

  private cancelPushRelease(): void {
    if (this.pushReleaseTimer) clearTimeout(this.pushReleaseTimer);
    this.pushReleaseTimer = null;
  }

  private applyMicrophone(): void {
    const open = this.pushReleaseTimer !== null || shouldSendAudio(this.state, this.pushHeld);
    this.stream?.getAudioTracks().forEach((track) => {
      track.enabled = open && !this.state.muted;
    });
  }

  // Reply audio of a response the candidate or Stop reply cut off may still start before the next
  // response_created; it is neither the reply to the new turn nor a spoken cut-in.
  private staleReply = false;

  private markStaleIfReplying(): void {
    if (this.state.responseActive || this.state.playing) this.staleReply = true;
  }

  private send(message: Record<string, unknown>): boolean {
    if (this.channel?.readyState !== "open") return false;
    this.channel.send(JSON.stringify(message));
    return true;
  }

  private async connect(): Promise<void> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      if (this.closed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      this.applyMicrophone();
    } catch (err) {
      this.fail(
        err instanceof Error && err.name === "NotAllowedError"
          ? "Microphone access was denied."
          : "Could not start the live connection.",
      );
      return;
    }
    await this.openConnection();
  }

  // One connection to the service. It must report session.updated within START_TIMEOUT_MS or the session ends.
  private async openConnection(): Promise<void> {
    const attempt = ++this.attempt;
    const current = () => !this.closed && attempt === this.attempt;
    this.startTimer = setTimeout(() => {
      if (current()) this.fail("The live connection did not start within 20 seconds. Check your connection and try again.");
    }, START_TIMEOUT_MS);
    try {
      const pc = new RTCPeerConnection();
      this.pc = pc;
      const replyAudio = new Audio();
      replyAudio.autoplay = true;
      this.replyAudio = replyAudio;
      pc.ontrack = (event) => {
        if (current()) replyAudio.srcObject = event.streams[0];
      };
      this.stream?.getAudioTracks().forEach((track) => pc.addTrack(track, this.stream as MediaStream));

      const channel = pc.createDataChannel("oai-events");
      this.channel = channel;
      channel.onopen = () => {
        if (!current()) return;
        const instructions = this.reconnects > 0 ? buildResumeInstructions(this.options.instructions, this.history) : this.options.instructions;
        this.send(buildSessionUpdate(instructions, this.state.mode));
      };
      channel.onmessage = (event) => {
        if (current()) this.onMessage(String(event.data));
      };
      channel.onclose = () => {
        if (current()) this.lose("The live connection closed.");
      };
      pc.onconnectionstatechange = () => {
        if (!current()) return;
        if (this.graceTimer) clearTimeout(this.graceTimer);
        this.graceTimer = null;
        if (pc.connectionState === "failed" || pc.connectionState === "closed") this.lose("The live connection closed.");
        else if (pc.connectionState === "disconnected") {
          this.graceTimer = setTimeout(() => {
            if (current()) this.lose("The live connection closed.");
          }, DISCONNECT_GRACE_MS);
        }
      };

      await pc.setLocalDescription(await pc.createOffer());
      await waitForIceCandidates(pc);
      if (!current()) return;
      const answer = await window.liveAPI.signal(pc.localDescription?.sdp ?? "", this.options.model);
      if (!current()) return;
      if (!answer.ok) {
        // A refusal such as a bad key would be refused again; only a lost connection earns the one reconnect.
        this.fail(answer.error);
        return;
      }
      await pc.setRemoteDescription({ type: "answer", sdp: answer.sdp });
    } catch {
      if (current()) this.fail("Could not start the live connection.");
    }
  }

  // The connection is gone or never came up. One replacement per session, carrying the conversation so far.
  private lose(error: string): void {
    if (this.closed) return;
    // A reply cut off by the drop is marked as such, as when the candidate cuts it off.
    this.apply(stopReply(this.state));
    if (this.reconnects >= MAX_RECONNECTS) {
      this.fail(error);
      return;
    }
    this.reconnects += 1;
    this.dropConnection();
    this.callbacks.onNotice("Reconnecting the live connection…");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed) void this.openConnection();
    }, RECONNECT_DELAY_MS);
  }

  // Closes the current connection and silences its callbacks; the microphone stream stays for the next one.
  private dropConnection(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.attempt += 1;
    this.cancelPushRelease();
    this.pushHeld = false;
    this.callbacks.onInterviewerSpeaking(false);
    if (this.replyAudio) {
      this.replyAudio.pause();
      this.replyAudio.srcObject = null;
      this.replyAudio = null;
    }
    const channel = this.channel;
    this.channel = null;
    if (channel) {
      channel.onopen = null;
      channel.onclose = null;
      channel.onmessage = null;
      channel.close();
    }
    const pc = this.pc;
    this.pc = null;
    if (pc) {
      pc.onconnectionstatechange = null;
      pc.ontrack = null;
      pc.close();
    }
    this.staleReply = false;
    this.state = { ...initialLiveState(this.state.mode), muted: this.state.muted };
    this.applyMicrophone();
  }

  private onMessage(raw: string): void {
    const event = parseServerEvent(raw);
    if (!event || this.closed) return;
    if (event.type === "response_created") this.staleReply = false;
    if (event.type === "speech_started") {
      if (this.state.mode === "auto" && this.state.playing) this.callbacks.onCutIn();
      if (this.state.mode === "auto") this.markStaleIfReplying();
      this.callbacks.onCandidateSpeaking(true);
    }
    if (event.type === "speech_stopped") {
      this.turnEndedAt = performance.now();
      this.callbacks.onCandidateSpeaking(false);
      if (this.state.mode === "auto") this.callbacks.onTurnSubmitted();
    }
    this.apply(handleServerEvent(this.state, event));
  }

  private apply(step: Step): void {
    this.state = step.state;
    for (const message of step.send) this.send(message);
    for (const effect of step.effects) this.runEffect(effect);
  }

  private runEffect(effect: LiveEffect): void {
    switch (effect.kind) {
      case "sendOpening":
        if (this.startTimer) clearTimeout(this.startTimer);
        this.startTimer = null;
        this.turnEndedAt = performance.now();
        if (this.reconnects > 0) this.callbacks.onNotice("");
        if (this.reconnects > 0 && this.history.some((turn) => turn.text.trim() !== "")) {
          // Instructions on a single request may stand in for the session's, so this one repeats the interviewer's
          // role, the question and the interview so far beside the guidance to carry on.
          const instructions = `${buildResumeInstructions(this.options.instructions, this.history)}\n\n${this.options.resumeInstruction}`;
          this.send({ type: "response.create", response: { instructions } });
        } else {
          this.send({ type: "response.create", response: { instructions: this.options.openingInstruction } });
        }
        this.resolveReady?.();
        this.resolveReady = null;
        this.rejectReady = null;
        break;
      case "stopPlayback":
        // Audio already in the browser's buffer would otherwise play out after Stop.
        if (this.replyAudio) this.replyAudio.muted = true;
        this.callbacks.onInterviewerSpeaking(false);
        break;
      case "playbackStarted":
        if (this.replyAudio) this.replyAudio.muted = false;
        this.callbacks.onInterviewerSpeaking(true);
        if (!this.staleReply) this.callbacks.onReplyStarted();
        break;
      case "playbackStopped":
        this.callbacks.onInterviewerSpeaking(false);
        break;
      case "firstAudio":
        if (this.turnEndedAt !== null) this.callbacks.onFirstAudio(Math.round(performance.now() - this.turnEndedAt));
        this.turnEndedAt = null;
        break;
      case "markInterrupted":
        this.callbacks.onCaptionInterrupted(effect.itemId);
        break;
      case "caption":
        this.history = recordTurn(this.history, effect);
        this.callbacks.onCaption(effect);
        break;
      case "error":
        if (this.resolveReady) this.fail(effect.message);
        else this.callbacks.onNotice(effect.message);
        break;
    }
  }

  private fail(message: string): void {
    this.finish(message);
  }

  private finish(error?: string): void {
    if (this.closed) return;
    this.closed = true;
    this.dropConnection();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (error) this.rejectReady?.(new Error(error));
    this.resolveReady = null;
    this.rejectReady = null;
    this.callbacks.onClosed(error);
  }
}

// The offer is empty of network candidates until gathering finishes, and OpenAI rejects that offer.
function waitForIceCandidates(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onChange);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === "complete") done();
    };
    const timer = setTimeout(done, 2000);
    pc.addEventListener("icegatheringstatechange", onChange);
  });
}
