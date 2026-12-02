import {
  HIRE_DECISIONS,
  type FeedbackChange,
  type FeedbackMoment,
  type FeedbackTakeaway,
  type HireConfidence,
  type InterviewLevel,
} from "../../../entities/interview/model/types";
import type { JudgeReport } from "../../../entities/recording/model/types";

// Bump when the rubric text or its anchors in buildJudgePrompt change, so later scoring compares like with like.
export const RUBRIC_VERSION = "1";

const CONFIDENCES: readonly HireConfidence[] = ["low", "medium", "high"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Reads a number of milliseconds, or a clock string such as "1:23" or "1:02:03". */
function parseClock(value: string): number | undefined {
  const parts = value.trim().split(":");
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return undefined;
  const nums = parts.map(Number);
  const seconds = nums.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : nums[0] * 60 + nums[1];
  return seconds * 1000;
}

function parseMoments(value: unknown): FeedbackMoment[] {
  if (!Array.isArray(value)) return [];
  const moments: FeedbackMoment[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const atMs =
      typeof item.atMs === "number" && Number.isFinite(item.atMs)
        ? Math.max(0, Math.round(item.atMs))
        : typeof item.at === "string"
          ? parseClock(item.at)
          : undefined;
    if (atMs === undefined) continue;
    moments.push({ atMs, label: text(item.label) });
  }
  return moments;
}

function parseTakeaways(value: unknown): FeedbackTakeaway[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isRecord)
    .map((item) => ({ title: text(item.title), detail: text(item.detail), moments: parseMoments(item.moments) }))
    .filter((t) => t.title !== "");
}

function parseChanges(value: unknown): FeedbackChange[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isRecord)
    .map((item) => ({
      title: text(item.title),
      whatHappened: text(item.whatHappened),
      example: text(item.example),
      drill: text(item.drill),
      moments: parseMoments(item.moments),
    }))
    .filter((c) => c.title !== "");
}

/** Reports written before interviews existed have no hire call and open in the old report dialog. */
export function hasHireCall(report: JudgeReport | null | undefined): report is JudgeReport & { decision: NonNullable<JudgeReport["decision"]> } {
  return Boolean(report?.decision);
}

type FeedbackContext = { sessionId: string; model: string; judgedAt: string; level: InterviewLevel };

/** Builds a version 2 report from the model's JSON. strengths and improvements are derived so the old report dialog still reads the file. */
export function parseInterviewFeedback(raw: unknown, context: FeedbackContext): JudgeReport {
  if (!isRecord(raw) || !Array.isArray(raw.dimensions) || typeof raw.overallScore !== "number") {
    throw new Error("Invalid feedback: the model's answer is missing dimensions or overallScore.");
  }
  const decision = HIRE_DECISIONS.find((d) => d === raw.decision);
  if (!decision) {
    throw new Error(
      "Invalid feedback: the model's answer has no hire call (no_hire, lean_no_hire, lean_hire or hire).",
    );
  }
  const confidence = CONFIDENCES.find((c) => c === raw.confidence) ?? "medium";
  const takeaways = parseTakeaways(raw.takeaways);
  const doDifferently = parseChanges(raw.doDifferently);
  const keepDoing = parseTakeaways(raw.keepDoing);
  return {
    sessionId: context.sessionId,
    model: context.model,
    judgedAt: context.judgedAt,
    dimensions: raw.dimensions as JudgeReport["dimensions"],
    overallScore: raw.overallScore,
    strengths: keepDoing.map((k) => `${k.title}: ${k.detail}`),
    improvements: doDifferently.map((c) => `${c.title}: ${c.whatHappened} Next time: ${c.example}`),
    reportVersion: 2,
    rubricVersion: RUBRIC_VERSION,
    level: context.level,
    decision,
    confidence,
    summary: text(raw.summary),
    takeaways,
    doDifferently,
    keepDoing,
  };
}
