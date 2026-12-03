import type { HireConfidence, HireDecision, InterviewLevel } from "../../../entities/interview/model/types";
import type { JudgeReport } from "../../../entities/recording/model/types";
import { RUBRIC_DIMENSIONS } from "./feedback";

export type Dimension = (typeof RUBRIC_DIMENSIONS)[number];
export type Check = { id: string; dimension: Dimension; text: string };

// Five yes/no checks per dimension. A dimension's score comes only from how many its checks pass (scoreDimension),
// so the model never picks a number. Changing a check's meaning bumps RUBRIC_VERSION in feedback.ts.
const WORDS: Record<Dimension, readonly [string, string][]> = {
  "Requirements & Scope": [
    ["req-functional", "Stated or asked for the core functional requirements before drawing the architecture."],
    ["req-quality", "Named at least one non-functional requirement (latency, availability, consistency, scale) with a target or a reason."],
    ["req-out-of-scope", "Said what is NOT being built."],
    ["req-estimates", "Turned the interviewer's numbers into a rough QPS, storage or bandwidth estimate (order of magnitude is enough)."],
    ["req-clarify", "Asked at least one question to clear up an ambiguity before designing."],
  ],
  "Problem Navigation": [
    ["nav-order", "Drew the first component only after stating requirements or scope."],
    ["nav-crux", "Named the hardest part of the problem (the crux) before the first deep dive."],
    ["nav-flow", "Finished a high-level design from end to end before going deep on one part."],
    ["nav-pace", "Began the first deep dive no later than about 55% of the way through the session."],
    ["nav-return", "Went back to the requirements or the crux to confirm the design meets them."],
  ],
  "High-Level Architecture": [
    ["hla-components", "Drew the main components of the core flow (entry point, services, storage)."],
    ["hla-roles", "Said what each major component is responsible for."],
    ["hla-flow", "Showed how a request or data moves end to end, and the arrows on the board match what was said."],
    ["hla-covers", "The design covers every functional requirement the candidate stated."],
    ["hla-justified", "Every component on the board has a stated purpose; none was added without a reason."],
  ],
  "Tradeoffs & Reasoning": [
    ["trd-options", "Compared at least two options for one decision before choosing."],
    ["trd-reason", "Gave a reason tied to a requirement or number for a choice."],
    ["trd-cost", "Named a downside or cost of something they chose."],
    ["trd-critical", "Compared options for at least two of the hardest or most critical parts."],
    ["trd-pushback", "Answered an interviewer challenge or new constraint with a reason, or changed a choice because of it."],
  ],
  "Deep Dives": [
    ["dd-critical", "Went deep on a component on the critical path."],
    ["dd-options", "Compared at least two options inside a deep dive before picking one."],
    ["dd-internals", "Explained how it works inside (data structure, algorithm, protocol or schema)."],
    ["dd-numbers", "Used numbers (sizes, rates, latencies) inside a deep dive."],
    ["dd-two", "Went deep on at least two different components."],
  ],
  Scalability: [
    ["sc-bottleneck", "Tied each scaling measure (cache, queue, shard, replica) to a bottleneck they named first."],
    ["sc-redundancy", "Addressed single points of failure or redundancy."],
    ["sc-cache", "Addressed caching with invalidation or expiry, or said why none is needed."],
    ["sc-async", "Used a queue or async path for work that need not be synchronous, or said why none is needed."],
    ["sc-partition", "Addressed partitioning or sharding with the key chosen, or hot keys or hot shards."],
  ],
  "Data & API Design": [
    ["api-entities", "Named the main entities and their key fields."],
    ["api-store", "Chose a kind of data store and gave a reason."],
    ["api-calls", "Defined the main API calls with their inputs and outputs."],
    ["api-access", "Tied the schema or indexes to the read and write patterns."],
    ["api-failure", "Addressed failure modes (retries, idempotency, partial failure or consistency)."],
  ],
  Communication: [
    ["com-narrate", "Explained their reasoning out loud while drawing; no stretch of about two minutes of silent drawing."],
    ["com-plain", "Used clear terms and explained jargon or used an analogy."],
    ["com-checkin", "Checked in with the interviewer at a transition or invited feedback."],
    ["com-wrapup", "Summarised the design end to end and named its bottlenecks and next improvements."],
    ["com-gaps", "Said what they did not cover."],
  ],
};

export const CHECKLIST: readonly Check[] = RUBRIC_DIMENSIONS.flatMap((dimension) =>
  WORDS[dimension].map(([id, text]) => ({ id, dimension, text })),
);

export type CheckAnswer = { id: string; met: boolean; hinted: boolean; quote: string; atMs?: number };
export type VotedCheck = CheckAnswer & { votes: number; runs: number };

/** Reads one run's JSON. A check with no answer, or a "met" with no quote, counts as not seen: a claim needs evidence. */
export function parseRunAnswer(raw: unknown): CheckAnswer[] {
  const list = typeof raw === "object" && raw !== null ? (raw as { checks?: unknown }).checks : undefined;
  if (!Array.isArray(list)) throw new Error("Invalid checklist answer: no checks list.");
  const byId = new Map<string, Record<string, unknown>>();
  for (const item of list) {
    if (typeof item === "object" && item !== null && typeof (item as { id?: unknown }).id === "string") {
      byId.set((item as { id: string }).id, item as Record<string, unknown>);
    }
  }
  if (!CHECKLIST.some((c) => byId.has(c.id))) throw new Error("Invalid checklist answer: no known check ids.");
  return CHECKLIST.map((c) => {
    const item = byId.get(c.id);
    const quote = typeof item?.quote === "string" ? item.quote.trim() : "";
    const met = item?.met === true && quote !== "";
    return { id: c.id, met, hinted: met && item?.hinted === true, quote: met ? quote : "", atMs: met ? clockToMs(item?.at) : undefined };
  });
}

function clockToMs(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const parts = value.trim().split(":");
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return undefined;
  const n = parts.map(Number);
  return (n.length === 3 ? n[0] * 3600 + n[1] * 60 + n[2] : n[0] * 60 + n[1]) * 1000;
}

/** A check passes when more than half of the runs that answered say it is met; a tie is not a pass. */
export function voteChecks(runs: CheckAnswer[][]): VotedCheck[] {
  return CHECKLIST.map((c, i) => {
    const answers = runs.map((r) => r[i]);
    const yes = answers.filter((a) => a.met);
    const met = yes.length * 2 > answers.length;
    // The kept quote comes from the earliest run that met it, so the report cites a real moment.
    const shown = met ? yes[0] : answers[0];
    return {
      id: c.id,
      met,
      hinted: met && yes.filter((a) => a.hinted).length * 2 > yes.length,
      quote: met ? shown.quote : "",
      atMs: met ? shown.atMs : undefined,
      votes: yes.length,
      runs: answers.length,
    };
  });
}

/**
 * Dimension score from its five checks. A pass that came after an interviewer hint counts half.
 * Points 0 or 1 -> 1; 2 -> 2; 3 -> 3; 4 -> 4; 5 -> 5, rounding half up.
 */
export function scoreDimension(checks: readonly VotedCheck[]): number {
  const points = checks.reduce((sum, c) => sum + (c.met ? (c.hinted ? 0.5 : 1) : 0), 0);
  return Math.min(5, Math.max(1, Math.floor(points + 0.5)));
}

// The written hire rule. A level sets how high the average of the eight scores must be for "hire"; one step down is
// "lean_hire", a further step "lean_no_hire", below that "no_hire". Hire also needs no dimension at 2 or below,
// and from Senior up the tradeoffs and deep-dive dimensions at 3 or above.
export const HIRE_RULE: Record<InterviewLevel, { hireAt: number; mustBeAtLeast3: readonly Dimension[] }> = {
  Junior: { hireAt: 3, mustBeAtLeast3: [] },
  "Mid-level": { hireAt: 3.5, mustBeAtLeast3: [] },
  Senior: { hireAt: 4, mustBeAtLeast3: ["Tradeoffs & Reasoning", "Deep Dives"] },
  Staff: { hireAt: 4.4, mustBeAtLeast3: ["Tradeoffs & Reasoning", "Deep Dives", "Scalability"] },
};
const STEP = 0.6;

export function hireDecision(level: InterviewLevel, scores: Record<Dimension, number>): HireDecision {
  const rule = HIRE_RULE[level];
  const values = RUBRIC_DIMENSIONS.map((d) => scores[d]);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const clean = values.every((v) => v > 2) && rule.mustBeAtLeast3.every((d) => scores[d] >= 3);
  if (mean >= rule.hireAt && clean) return "hire";
  if (mean >= rule.hireAt - STEP) return "lean_hire";
  if (mean >= rule.hireAt - 2 * STEP) return "lean_no_hire";
  return "no_hire";
}

/** Confidence from how many checks the runs split on. A failed run is an empty chair and lowers it. */
export function confidenceFrom(voted: readonly VotedCheck[], attempted: number): HireConfidence {
  const succeeded = voted[0]?.runs ?? 0;
  const split = voted.filter((c) => c.votes !== 0 && c.votes !== c.runs).length / voted.length;
  if (succeeded < 2) return "low";
  if (succeeded < attempted) return split < 0.1 ? "medium" : "low";
  return split < 0.1 ? "high" : split < 0.25 ? "medium" : "low";
}

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export type Scored = Pick<JudgeReport, "dimensions" | "overallScore"> & {
  decision: HireDecision;
  confidence: HireConfidence;
  checks: VotedCheck[];
  runs: { attempted: number; succeeded: number };
};

/** Maps voted checks to the saved score, hire call and confidence. */
export function scoreChecklist(level: InterviewLevel, voted: VotedCheck[], attempted: number): Scored {
  const scores = {} as Record<Dimension, number>;
  const dimensions = RUBRIC_DIMENSIONS.map((name) => {
    const own = CHECKLIST.map((c, i) => ({ c, v: voted[i] })).filter((x) => x.c.dimension === name);
    scores[name] = scoreDimension(own.map((x) => x.v));
    const observations = own.map(({ c, v }) =>
      v.met
        ? `Seen${v.atMs !== undefined ? ` at ${clock(v.atMs)}` : ""}${v.hinted ? " after an interviewer hint" : ""}: ${c.text} "${v.quote}"`
        : `Not seen: ${c.text}`,
    );
    return { name, score: scores[name], observations };
  });
  const mean = RUBRIC_DIMENSIONS.reduce((sum, d) => sum + scores[d], 0) / RUBRIC_DIMENSIONS.length;
  return {
    dimensions,
    overallScore: Math.round(mean * 10) / 10,
    decision: hireDecision(level, scores),
    confidence: confidenceFrom(voted, attempted),
    checks: voted,
    runs: { attempted, succeeded: voted[0]?.runs ?? 0 },
  };
}
