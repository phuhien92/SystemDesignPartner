import type { ChatbotMessage, ExcalidrawElementData, TranscriptionSegment } from "../../../shared/types";
import type {
  FeedbackChange,
  FeedbackTakeaway,
  HireConfidence,
  HireDecision,
  InterviewLevel,
  InterviewMeta,
  TranscriptTurn,
} from "../../interview/model/types";

export type { ChatbotMessage, TranscriptionSegment };

export type JudgeDimension = {
  name: string;
  score: number;
  observations: string[];
};

/** One run's answer to one yes/no check of the rubric (version 2). */
export type JudgeAnswer = {
  id: string;
  met: boolean;
  hinted: boolean;
  quote: string;
  atMs?: number;
};

/** A check as voted across the runs. */
export type JudgeCheck = JudgeAnswer & {
  /** Runs that said met, out of the runs that answered. */
  votes: number;
  runs: number;
};

export type JudgeReport = {
  sessionId: string;
  model: string;
  judgedAt: string;
  dimensions: JudgeDimension[];
  overallScore: number;
  strengths: string[];
  improvements: string[];
  // Written for interviews only (reportVersion 2). The fields above keep their old meaning so the old dialog still reads these files.
  reportVersion?: 2;
  rubricVersion?: string;
  level?: InterviewLevel;
  decision?: HireDecision;
  confidence?: HireConfidence;
  summary?: string;
  takeaways?: FeedbackTakeaway[];
  doDifferently?: FeedbackChange[];
  keepDoing?: FeedbackTakeaway[];
  // Rubric version 2: the voted checks the scores come from, and how many scoring runs were tried and answered, with each run's own answers so a minority can be audited.
  checks?: JudgeCheck[];
  runs?: { attempted: number; succeeded: number; answers: JudgeAnswer[][] };
};

export type JudgeStatus =
  | { state: "idle" }
  | { state: "running"; sessionId: string }
  | { state: "done"; sessionId: string; report: JudgeReport }
  | { state: "error"; sessionId: string; error: string };

export type RecordedAction =
  | "element_created"
  | "element_deleted"
  | "element_moved"
  | "element_resized"
  | "element_rotated"
  | "element_restyled"
  | "element_reshaped"
  | "text_edited"
  | "scene_cleared"
  | "speech"
  | "question_generated"
  | "candidate_question"
  | "interviewer_response";

export type EventChanges = Record<string, { from: unknown; to: unknown }>;

export type InteractionEvent = {
  seq: number;
  timestamp?: string;
  elapsedMs?: number;
  action: RecordedAction;
  summary: string;
  elementId?: string;
  elementType?: string;
  snapshot?: Record<string, unknown>;
};

export type RecordingSession = {
  schemaVersion: string;
  app: "system-design-ai";
  sessionId: string;
  canvasId: string;
  canvasName: string;
  name?: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  eventCount: number;
  events: InteractionEvent[];
  finalScene: {
    elements: ExcalidrawElementData[];
    appState?: {
      viewBackgroundColor: string;
      theme?: string;
    };
  };
  question?: string;
  narrative?: string;
  hasAudio?: boolean;
  audioMimeType?: string;
  transcription?: TranscriptionSegment[];
  chatHistory?: ChatbotMessage[];
  // Set on interviews started from the dashboard (schemaVersion 1.4); plain recordings leave them out.
  kind?: "interview";
  interview?: InterviewMeta;
  transcript?: TranscriptTurn[];
  // Session-clock spans where the microphone recording was suspended (a Speak session); audio time maps to session time through them.
  audioGaps?: { startMs: number; endMs: number }[];
  // Set when the interview was interrupted and resumed (schemaVersion 1.5): where on the session clock each resume picked up.
  resumes?: { atMs: number; resumedAt: string }[];
};

export type RecordingSummary = Pick<
  RecordingSession,
  "sessionId" | "canvasId" | "canvasName" | "startedAt" | "endedAt" | "durationMs" | "eventCount"
> & {
  hasAudio?: boolean;
  hasTranscription?: boolean;
  kind?: "interview";
};
