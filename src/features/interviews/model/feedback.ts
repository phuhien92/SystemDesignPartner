import {
  HIRE_DECISIONS,
  type FeedbackChange,
  type FeedbackMoment,
  type FeedbackTakeaway,
  type HireConfidence,
  type InterviewLevel,
} from "../../../entities/interview/model/types";
import type { JudgeReport } from "../../../entities/recording/model/types";
import type { Scored } from "./checklist";

// Bump when a check's meaning in checklist.ts, its score map or the hire rule changes, so later scoring compares like with like.
export const RUBRIC_VERSION = "2";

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

// The eight dimensions of the rubric in checklist.ts, by name; a report must score each exactly once.
export const RUBRIC_DIMENSIONS = [
  "Requirements & Scope",
  "Problem Navigation",
  "High-Level Architecture",
  "Tradeoffs & Reasoning",
  "Deep Dives",
  "Scalability",
  "Data & API Design",
  "Communication",
] as const;

function parseDimensions(value: unknown): JudgeReport["dimensions"] {
  if (!Array.isArray(value) || value.length !== RUBRIC_DIMENSIONS.length) {
    throw new Error("Invalid feedback: expected eight scored dimensions.");
  }
  const parsed = value.map((item, i) => {
    if (!isRecord(item)) throw new Error(`Invalid feedback: dimension ${i + 1} is not an object.`);
    const name = text(item.name);
    const score = item.score;
    if (name === "" || typeof score !== "number" || !Number.isFinite(score) || score < 1 || score > 5) {
      throw new Error(`Invalid feedback: dimension ${i + 1} needs a name and a score from 1 to 5.`);
    }
    if (!Array.isArray(item.observations)) {
      throw new Error(`Invalid feedback: dimension "${name}" has no observations.`);
    }
    const observations = item.observations.map(text).filter((o) => o !== "");
    if (observations.length === 0) throw new Error(`Invalid feedback: dimension "${name}" has no observations.`);
    return { name, score, observations } as JudgeReport["dimensions"][number];
  });
  const missing = RUBRIC_DIMENSIONS.filter((name) => parsed.filter((d) => d.name === name).length !== 1);
  if (missing.length > 0) throw new Error(`Invalid feedback: the eight rubric dimensions must each appear once (check ${missing[0]}).`);
  return parsed;
}

function checkMoments(moments: unknown, where: string): void {
  if (!Array.isArray(moments)) throw new Error(`Invalid feedback: ${where} has no moments list.`);
  for (const m of moments) {
    if (!isRecord(m) || typeof m.atMs !== "number" || !Number.isFinite(m.atMs) || typeof m.label !== "string") {
      throw new Error(`Invalid feedback: a moment in ${where} is malformed.`);
    }
  }
}

function checkTexts(items: unknown, where: string, fields: readonly string[]): void {
  if (!Array.isArray(items)) throw new Error(`Invalid feedback: ${where} is missing.`);
  for (const item of items) {
    if (!isRecord(item) || fields.some((f) => typeof item[f] !== "string")) {
      throw new Error(`Invalid feedback: an entry in ${where} is malformed.`);
    }
    checkMoments(item.moments, where);
  }
}

/**
 * A version 2 report (or any report with a hire call) must carry everything the feedback page draws, and say which
 * interview and level it is for. Called on the model's answer and on a saved file before it is shown; only a
 * report from before interviews existed (no version, no hire call) is not checked.
 */
export function assertDisplayableFeedback(
  report: JudgeReport,
  expected?: { sessionId: string; level: InterviewLevel },
): void {
  const isInterviewReport = report.reportVersion === 2 || (report.decision !== undefined && report.decision !== null);
  if (!isInterviewReport) return;
  if (!HIRE_DECISIONS.some((d) => d === report.decision)) throw new Error("Invalid feedback: no hire call.");
  if (expected && (report.sessionId !== expected.sessionId || report.level !== expected.level)) {
    throw new Error("Invalid feedback: this report belongs to a different interview.");
  }
  parseDimensions(report.dimensions);
  // The page draws the saved observations as they are, and parseDimensions drops blanks from the model's answer,
  // so the saved ones are read raw.
  for (const d of report.dimensions) {
    if (d.observations.some((o) => typeof o !== "string" || o.trim() === "")) {
      throw new Error(`Invalid feedback: dimension "${d.name}" has a blank observation.`);
    }
  }
  if (!CONFIDENCES.some((c) => c === report.confidence)) throw new Error("Invalid feedback: no confidence.");
  if (typeof report.summary !== "string" || report.summary.trim() === "") throw new Error("Invalid feedback: no summary.");
  if (typeof report.overallScore !== "number" || !Number.isFinite(report.overallScore)) {
    throw new Error("Invalid feedback: no overall score.");
  }
  checkTexts(report.takeaways, "takeaways", ["title", "detail"]);
  checkTexts(report.doDifferently, "doDifferently", ["title", "whatHappened", "example", "drill"]);
  checkTexts(report.keepDoing, "keepDoing", ["title", "detail"]);
}

type FeedbackContext = { sessionId: string; model: string; judgedAt: string; level: InterviewLevel };

/** Builds a version 2 report from the model's JSON. strengths and improvements are derived so the old report dialog still reads the file. */
export function parseInterviewFeedback(raw: unknown, context: FeedbackContext): JudgeReport {
  if (!isRecord(raw) || typeof raw.overallScore !== "number" || !Number.isFinite(raw.overallScore)) {
    throw new Error("Invalid feedback: the model's answer is missing dimensions or overallScore.");
  }
  const decision = HIRE_DECISIONS.find((d) => d === raw.decision);
  if (!decision) {
    throw new Error(
      "Invalid feedback: the model's answer has no hire call (no_hire, lean_no_hire, lean_hire or hire).",
    );
  }
  const confidence = CONFIDENCES.find((c) => c === raw.confidence);
  if (!confidence) throw new Error('Invalid feedback: confidence must be "low", "medium" or "high".');
  const dimensions = parseDimensions(raw.dimensions);
  if (text(raw.summary) === "") throw new Error("Invalid feedback: the model's answer has no summary.");
  if (![raw.takeaways, raw.doDifferently, raw.keepDoing].every(Array.isArray)) {
    throw new Error("Invalid feedback: takeaways, doDifferently or keepDoing is missing.");
  }
  const takeaways = parseTakeaways(raw.takeaways);
  const doDifferently = parseChanges(raw.doDifferently);
  const keepDoing = parseTakeaways(raw.keepDoing);
  return {
    sessionId: context.sessionId,
    model: context.model,
    judgedAt: context.judgedAt,
    dimensions,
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

/**
 * Builds the saved report from the voted checklist (scores, hire call, confidence) and the written feedback. The model's
 * write-up carries no score or hire call; parseInterviewFeedback refuses anything the page could not draw.
 */
export function checklistReport(scored: Scored, writeup: unknown, context: FeedbackContext): JudgeReport {
  const { checks, runs, reason: _reason, ...scores } = scored;
  const written = isRecord(writeup) ? writeup : {};
  const report = parseInterviewFeedback({ ...written, ...scores }, context);
  return { ...report, checks, runs };
}
