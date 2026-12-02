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

// A wait for the reply starts when a turn is accepted and ends when reply audio or new speech begins.
export type AwaitingEvent =
  | "candidate-stopped"
  | "push-released"
  | "typed-line"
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
  mode: "auto" | "push";
  // The push was held long enough for the provider to send it as a turn.
  pushAccepted: boolean;
};

// The time the current wait began, or null when none is pending. Every new wait gets its own start,
// so its 10 s deadline never inherits an earlier one.
export function awaitingSinceAfter(
  prev: number | null,
  event: AwaitingEvent,
  now: number,
  ctx: AwaitingContext,
): number | null {
  switch (event) {
    case "went-live":
      return now;
    case "typed-line":
      return ctx.live ? now : null;
    case "push-released":
      return ctx.live && !ctx.muted && ctx.pushAccepted ? now : prev;
    case "candidate-stopped":
      // In push mode the release, not the voice detector, decides the turn.
      if (!ctx.live || ctx.muted) return null;
      return ctx.mode === "auto" ? now : prev;
    default:
      return null;
  }
}

// The timer set for one wait fires with that wait's start; a newer wait is left alone.
export function awaitingSinceAtDeadline(current: number | null, firedFor: number): number | null {
  return current === firedFor ? null : current;
}
