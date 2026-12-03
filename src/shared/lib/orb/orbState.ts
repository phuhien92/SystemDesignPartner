export type OrbState = "off" | "connecting" | "listening" | "interviewer" | "you" | "thinking" | "muted";

export type OrbInput = {
  status: "idle" | "consent" | "connecting" | "live";
  muted: boolean;
  interviewerSpeaking: boolean;
  candidateSpeaking: boolean;
  awaitingReply: boolean;
};

export function orbState(live: OrbInput): OrbState {
  if (live.status === "idle" || live.status === "consent") return "off";
  if (live.status === "connecting") return "connecting";
  if (live.muted) return "muted";
  if (live.interviewerSpeaking) return "interviewer";
  if (live.candidateSpeaking) return "you";
  if (live.awaitingReply) return "thinking";
  return "listening";
}

// A wait for the reply starts when a provider reports it has sent or queued a turn (or the opening is sent)
// and ends when that turn's reply audio begins, or on mute, Stop reply or the end of the session. The service
// may not have accepted the turn yet; the wait is only for a reply the session itself asked for.
export type AwaitingEvent =
  | "turn-began"
  | "turn-submitted"
  | "went-live"
  | "reply-started"
  | "muted"
  | "reply-stopped"
  | "ended";

export const AWAITING_REPLY_CAP_MS = 10_000;

export type WaitState = {
  // When the current wait began, or null when no reply is pending. Each new wait gets its own start, so its
  // 10 s deadline never inherits an earlier one.
  since: number | null;
  // The reply to the current turn has already begun, so a late report of that turn's end starts no wait.
  replyStarted: boolean;
};

export type AwaitingContext = { live: boolean; muted: boolean };

export function waitStep(state: WaitState, event: AwaitingEvent, now: number, ctx: AwaitingContext): WaitState {
  switch (event) {
    case "turn-began":
      return { since: null, replyStarted: false };
    case "went-live":
      return { since: state.replyStarted ? null : now, replyStarted: state.replyStarted };
    case "turn-submitted":
      return { since: ctx.live && !ctx.muted && !state.replyStarted ? now : null, replyStarted: state.replyStarted };
    case "reply-started":
      return { since: null, replyStarted: true };
    case "ended":
      return { since: null, replyStarted: false };
    default:
      return { since: null, replyStarted: state.replyStarted };
  }
}

// How long the timer for a wait started at `since` still has to run.
export function awaitingTimeoutMs(since: number, now: number): number {
  return Math.max(0, since + AWAITING_REPLY_CAP_MS - now);
}

// The timer set for one wait fires with that wait's start; a newer wait is left alone.
export function awaitingSinceAtDeadline(current: number | null, firedFor: number): number | null {
  return current === firedFor ? null : current;
}
