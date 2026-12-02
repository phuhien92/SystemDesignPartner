import type { TranscriptTurn } from "../../../entities/interview/model/types";
import type { ChatbotMessage } from "../../../shared/types";

export type SpeakCaption = {
  role: "user" | "assistant";
  text: string;
  startMs: number;
  endMs: number;
  interrupted?: boolean;
};

// Typed and dictated chat messages are stamped once, when they are sent; a Speak caption has a span.
// Every time is already on the session clock (pauses left out), so turns sort without correction.
export function assembleTranscript(
  messages: readonly ChatbotMessage[],
  captions: readonly SpeakCaption[],
): TranscriptTurn[] {
  const chatTurns: TranscriptTurn[] = messages
    .filter((m) => m.text.trim() !== "")
    .map((m) => {
      const at = Math.max(0, Math.round(m.elapsedMs));
      return {
        role: m.role,
        text: m.text.trim(),
        startMs: at,
        endMs: at,
        source: m.source,
        ...(m.spokenFromMs !== undefined ? { spokenFromMs: Math.max(0, Math.round(m.spokenFromMs)) } : {}),
      };
    });
  const speakTurns: TranscriptTurn[] = captions
    .filter((c) => c.text.trim() !== "")
    .map((c) => {
      const startMs = Math.max(0, Math.round(c.startMs));
      return {
        role: c.role,
        text: c.text.trim(),
        startMs,
        endMs: Math.max(startMs, Math.round(c.endMs)),
        source: "speak" as const,
        ...(c.interrupted ? { interrupted: true } : {}),
      };
    });
  return [...chatTurns, ...speakTurns].sort((a, b) => a.startMs - b.startMs);
}

/** Audio time leaves out the spans where the recording was suspended; the session clock does not. */
export function audioToSessionMs(ms: number, gaps: readonly { startMs: number; endMs: number }[] = []): number {
  let t = ms;
  for (const gap of [...gaps].sort((a, b) => a.startMs - b.startMs)) {
    if (t >= gap.startMs) t += gap.endMs - gap.startMs;
  }
  return t;
}

/**
 * Recorded-audio segments the transcript does not already say. A dictated chat turn is the same words as the
 * audio segment recorded while it was spoken, so those segments are dropped; narration outside a dictation stays.
 */
export function audioOnlySegments(
  segments: readonly { startMs: number; endMs: number; text: string }[],
  turns: readonly TranscriptTurn[],
  gaps: readonly { startMs: number; endMs: number }[] = [],
): { startMs: number; endMs: number; text: string }[] {
  const dictated = turns.filter((t) => t.source === "voice").map((t) => ({ from: t.spokenFromMs ?? t.startMs, to: t.endMs }));
  return segments
    .map((s) => ({ ...s, startMs: audioToSessionMs(s.startMs, gaps), endMs: audioToSessionMs(s.endMs, gaps) }))
    .filter((s) => {
      const middle = (s.startMs + s.endMs) / 2;
      return !dictated.some((d) => middle >= d.from && middle <= d.to);
    });
}

export function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export function transcriptToText(turns: readonly TranscriptTurn[]): string {
  return turns
    .map(
      (t) =>
        `[${formatClock(t.startMs)}] ${t.role === "user" ? "Candidate" : "Interviewer"}${t.interrupted ? " (cut off)" : ""}: ${t.text}`,
    )
    .join("\n");
}
