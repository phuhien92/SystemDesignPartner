import { INTERVIEW_LEVELS, type InterviewMeta } from "../../../entities/interview/model/types";

// Kept free of imports beyond the interview types: the main process reads this file too, and it checks only the
// shape it needs. The renderer's own event, chat and caption types are assignable to these.
export type DraftEvent = { seq: number; elapsedMs: number; action: string; summary: string; [field: string]: unknown };
export type DraftMessage = {
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  elapsedMs: number;
  source: "text" | "voice";
  spokenFromMs?: number;
};
export type DraftCaption = { role: "user" | "assistant"; text: string; startMs: number; endMs: number; interrupted?: boolean };

export const INTERVIEW_DRAFT_VERSION = 1;

export type AudioGap = { startMs: number; endMs: number };

/**
 * A running interview as it stood at the last save. Everything is on the session clock, which leaves pauses
 * and the time the app was closed out. Audio bytes live in a file beside it; `audio` says whether there is one.
 */
export type InterviewDraft = {
  draftVersion: typeof INTERVIEW_DRAFT_VERSION;
  savedAt: string;
  sessionId: string;
  canvasId: string;
  canvasName: string;
  question?: string;
  interview: InterviewMeta;
  startedAt: string;
  /** Session-clock time of the save; a resumed interview continues from here. */
  elapsedMs: number;
  events: DraftEvent[];
  /** Closed spans where the microphone recording was suspended (a Speak session). */
  audioGaps: AudioGap[];
  /** Set when a Speak session was open at the save: the span runs from here until the interview resumes. */
  openAudioGapStartMs?: number;
  /** Present when audio was being recorded; savedMs is the session-clock time the saved audio reaches. */
  audio: { mimeType: string; savedMs: number } | null;
  /** Earlier interruptions of this same interview. */
  resumes: { atMs: number; resumedAt: string }[];
  messages: DraftMessage[];
  captions: DraftCaption[];
};

export type InterviewDraftSummary = {
  sessionId: string;
  canvasId: string;
  questionTitle: string;
  level: InterviewMeta["level"];
  mode: InterviewMeta["mode"];
  startedAt: string;
  savedAt: string;
  elapsedMs: number;
};

/** Ids become file names in the main process, so only plain ids pass. */
export function isSafeId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id);
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The draft if the value is a whole, readable one of this version; anything else is not a draft. */
export function parseInterviewDraft(value: unknown): InterviewDraft | undefined {
  if (!isObject(value) || value.draftVersion !== INTERVIEW_DRAFT_VERSION) return undefined;
  if (!isSafeId(value.sessionId) || !isSafeId(value.canvasId)) return undefined;
  if (typeof value.canvasName !== "string" || typeof value.startedAt !== "string" || typeof value.savedAt !== "string") return undefined;
  if (!isNumber(value.elapsedMs)) return undefined;
  const meta = value.interview;
  if (!isObject(meta) || typeof meta.questionTitle !== "string" || typeof meta.question !== "string") return undefined;
  if (!INTERVIEW_LEVELS.some((l) => l === meta.level) || (meta.mode !== "typed" && meta.mode !== "speak")) return undefined;
  if (!Array.isArray(value.events) || !value.events.every((e) => isObject(e) && isNumber(e.elapsedMs) && typeof e.action === "string")) return undefined;
  if (!Array.isArray(value.audioGaps) || !value.audioGaps.every((g) => isObject(g) && isNumber(g.startMs) && isNumber(g.endMs))) return undefined;
  if (value.openAudioGapStartMs !== undefined && !isNumber(value.openAudioGapStartMs)) return undefined;
  const audio = value.audio;
  if (audio !== null && !(isObject(audio) && typeof audio.mimeType === "string" && isNumber(audio.savedMs))) return undefined;
  if (!Array.isArray(value.resumes) || !value.resumes.every((r) => isObject(r) && isNumber(r.atMs) && typeof r.resumedAt === "string")) return undefined;
  if (!Array.isArray(value.messages) || !value.messages.every((m) => isObject(m) && typeof m.text === "string" && isNumber(m.elapsedMs) && (m.role === "user" || m.role === "assistant"))) return undefined;
  if (!Array.isArray(value.captions) || !value.captions.every((c) => isObject(c) && typeof c.text === "string" && isNumber(c.startMs) && isNumber(c.endMs) && (c.role === "user" || c.role === "assistant"))) return undefined;
  return value as unknown as InterviewDraft;
}

export function summarizeInterviewDraft(draft: InterviewDraft): InterviewDraftSummary {
  return {
    sessionId: draft.sessionId,
    canvasId: draft.canvasId,
    questionTitle: draft.interview.questionTitle,
    level: draft.interview.level,
    mode: draft.interview.mode,
    startedAt: draft.startedAt,
    savedAt: draft.savedAt,
    elapsedMs: draft.elapsedMs,
  };
}

/**
 * The span of the interview with no recorded audio between what was saved and where the resumed recording begins:
 * from the end of the saved audio (or the start of a Speak session that was open) to the resume point.
 */
export function resumeAudioGap(draft: Pick<InterviewDraft, "audio" | "elapsedMs" | "openAudioGapStartMs">): AudioGap | undefined {
  if (!draft.audio) return undefined;
  const startMs = Math.min(draft.audio.savedMs, draft.openAudioGapStartMs ?? draft.audio.savedMs, draft.elapsedMs);
  return draft.elapsedMs > startMs ? { startMs, endMs: draft.elapsedMs } : undefined;
}
