/** The id the app gives the question it puts on the board, so a saved board can tell it from the candidate's own text. */
export const QUESTION_ELEMENT_ID = "interview-question";

export const INTERVIEW_LEVELS = ["Junior", "Mid-level", "Senior", "Staff"] as const;
export type InterviewLevel = (typeof INTERVIEW_LEVELS)[number];

export type InterviewMode = "typed" | "speak";

/** How a turn was said: typed in chat, dictated into chat, or spoken in a live Speak session. */
export type TurnSource = "text" | "voice" | "speak";

export type TranscriptTurn = {
  role: "user" | "assistant";
  text: string;
  /** Milliseconds on the session clock, which leaves paused time out. */
  startMs: number;
  endMs: number;
  source: TurnSource;
  interrupted?: boolean;
  /** Dictated turns: when the candidate began speaking, so the same words in the recorded audio can be told apart. */
  spokenFromMs?: number;
};

export type InterviewMeta = {
  questionTitle: string;
  question: string;
  level: InterviewLevel;
  /** The mode chosen at Start; the candidate may switch mid-interview. */
  mode: InterviewMode;
};

/** Four steps, worst to best. The order is the scale shown on screen. */
export const HIRE_DECISIONS = ["no_hire", "lean_no_hire", "lean_hire", "hire"] as const;
export type HireDecision = (typeof HIRE_DECISIONS)[number];

export const HIRE_DECISION_LABELS: Record<HireDecision, string> = {
  no_hire: "No hire",
  lean_no_hire: "Lean no hire",
  lean_hire: "Lean hire",
  hire: "Hire",
};

export type HireConfidence = "low" | "medium" | "high";

export type FeedbackMoment = { atMs: number; label: string };

export type FeedbackTakeaway = { title: string; detail: string; moments: FeedbackMoment[] };

export type FeedbackChange = {
  title: string;
  whatHappened: string;
  example: string;
  drill: string;
  moments: FeedbackMoment[];
};

export type InterviewSummary = {
  sessionId: string;
  canvasId: string;
  questionTitle: string;
  startedAt: string;
  durationMs: number;
  level: InterviewLevel;
  mode: InterviewMode;
  /** Absent while feedback has not been written or was written by the old judge. */
  decision?: HireDecision;
};
