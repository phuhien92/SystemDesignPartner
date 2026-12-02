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
      return { role: m.role, text: m.text.trim(), startMs: at, endMs: at, source: m.source };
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
