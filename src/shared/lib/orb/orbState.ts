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

// A wait for the reply starts when the provider reports a submitted turn (or the opening is sent) and ends
// when reply audio or new speech begins, or on mute, Stop reply or the end of the session.
export type AwaitingEvent =
  | "turn-submitted"
  | "went-live"
  | "interviewer-started"
  | "candidate-started"
  | "muted"
  | "reply-stopped"
  | "ended";

export const AWAITING_REPLY_CAP_MS = 10_000;

export type AwaitingContext = {
  live: boolean;
  muted: boolean;
  // Reply audio is already playing: a late report of the turn that triggered it starts no wait.
  replyStarted: boolean;
};

// The time the current wait began, or null when none is pending. Every new wait gets its own start,
// so its 10 s deadline never inherits an earlier one.
export function awaitingSinceAfter(
  event: AwaitingEvent,
  now: number,
  ctx: AwaitingContext,
): number | null {
  switch (event) {
    case "went-live":
      return ctx.replyStarted ? null : now;
    case "turn-submitted":
      return ctx.live && !ctx.muted && !ctx.replyStarted ? now : null;
    default:
      return null;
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
