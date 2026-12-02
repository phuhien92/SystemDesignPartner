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

// awaitingReply covers the time after the candidate stops and before reply audio starts.
export type AwaitingEvent =
  | "candidate-stopped"
  | "push-released"
  | "typed-line"
  | "went-live"
  | "interviewer-started"
  | "candidate-started"
  | "muted"
  | "reply-stopped"
  | "ended"
  | "timeout";

export const AWAITING_REPLY_CAP_MS = 10_000;

export function awaitingReplyAfter(event: AwaitingEvent): boolean {
  switch (event) {
    case "candidate-stopped":
    case "push-released":
    case "typed-line":
    case "went-live":
      return true;
    case "interviewer-started":
    case "candidate-started":
    case "muted":
    case "reply-stopped":
    case "ended":
    case "timeout":
      return false;
  }
}
