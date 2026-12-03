import type { HireConfidence, HireDecision, InterviewLevel } from "../../../entities/interview/model/types";
import type { JudgeAnswer, JudgeCheck, JudgeReport } from "../../../entities/recording/model/types";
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
    ["com-narrate", "Explained their reasoning while drawing, by voice or in typed messages; no stretch of about two minutes of drawing with nothing explained."],
    ["com-plain", "Used clear terms and explained jargon or used an analogy."],
    ["com-checkin", "Checked in with the interviewer at a transition or invited feedback."],
    ["com-wrapup", "Summarised the design end to end and named its bottlenecks and next improvements."],
    ["com-gaps", "Said what they did not cover."],
  ],
};

export const CHECKLIST: readonly Check[] = RUBRIC_DIMENSIONS.flatMap((dimension) =>
  WORDS[dimension].map(([id, text]) => ({ id, dimension, text })),
);

export type CheckAnswer = JudgeAnswer;
export type VotedCheck = JudgeCheck;

/** What the candidate said or wrote, to ground a quote in. atMs is the session-clock time of a spoken line. */
export type EvidenceLine = { text: string; atMs?: number };

const ARROWS = new Set(["<->", "->", "<-", "--"]);

// Stand-ins that keep a sign, a decimal point or a thousands comma inside its number.
const MINUS = "\uE000";
const POINT = "\uE001";
const COMMA = "\uE002";

/**
 * Lower-cases and drops punctuation so a quote survives spacing and quote marks. Arrows, math signs and the sign and
 * point of a number stay, and a quote must match whole words and numbers, because they change what the candidate drew
 * or said ("Client -> Gateway" is not "Gateway -> Client", "p99 < 200ms" is not "p99 > 200ms", "2.5s" is not "2 5s").
 */
const squash = (text: string) =>
  text
    .toLowerCase()
    .replace(/(?<![\p{L}\p{N}<-])-(?=\d)/gu, MINUS)
    .replace(/(?<=\d)\.(?=\d)/g, POINT)
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, COMMA)
    .replace(/<->|->|<-|--|\p{Sm}/gu, " $& ")
    .replace(/[^\p{L}\p{N}\p{Sm}%\--]+/gu, " ")
    .split(" ")
    .map((t) => (ARROWS.has(t) ? t : t.replace(/-+/g, " ")))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

/** How far from the time a run cited a recorded line may sit and still be the line it meant. */
const CITE_TOLERANCE_MS = 30_000;

/**
 * Reads one run's JSON. The run must answer every check once with a yes or no, or it is refused whole (an empty chair).
 * A "met" counts only if its quote is found in the candidate's own words or in the drawing records the prompt showed.
 * The time is that of the recorded occurrence nearest the time the model cited, if that is within half a minute. A time
 * that is malformed or far from every occurrence is left blank, as is the time of a quote with several recorded
 * occurrences and no usable citation. A quote from the board has no recorded moment. The model's own time is never shown.
 */
export function parseRunAnswer(raw: unknown, evidence: readonly EvidenceLine[]): CheckAnswer[] {
  const list = typeof raw === "object" && raw !== null ? (raw as { checks?: unknown }).checks : undefined;
  if (!Array.isArray(list)) throw new Error("Invalid checklist answer: no checks list.");
  const byId = new Map<string, Record<string, unknown>>();
  for (const item of list) {
    const id = typeof item === "object" && item !== null ? (item as { id?: unknown }).id : undefined;
    if (typeof id !== "string" || !CHECKLIST.some((c) => c.id === id)) continue;
    if (byId.has(id)) throw new Error(`Invalid checklist answer: check ${id} is answered twice.`);
    byId.set(id, item as Record<string, unknown>);
  }
  const lines = evidence.map((e) => ({ ...e, text: squash(e.text) }));
  return CHECKLIST.map((c) => {
    const item = byId.get(c.id);
    if (!item || typeof item.met !== "boolean") throw new Error(`Invalid checklist answer: no yes or no for ${c.id}.`);
    const quote = typeof item.quote === "string" ? item.quote.trim() : "";
    const key = squash(quote);
    const found = item.met && key !== "" ? lines.filter((l) => ` ${l.text} `.includes(` ${key} `)) : [];
    if (found.length === 0) return { id: c.id, met: false, hinted: false, quote: "" };
    const said = clockToMs(item.at);
    const timed = found.filter((l) => l.atMs !== undefined);
    const nearest = said === undefined
      ? found.length === 1 ? found[0] : undefined
      : timed.reduce<(typeof timed)[number] | undefined>(
          (best, l) => (best === undefined || Math.abs(l.atMs! - said) < Math.abs(best.atMs! - said) ? l : best),
          undefined,
        );
    const atMs = nearest?.atMs !== undefined && (said === undefined || Math.abs(nearest.atMs - said) <= CITE_TOLERANCE_MS) ? nearest.atMs : undefined;
    return { id: c.id, met: true, hinted: item.hinted === true, quote, atMs };
  });
}

function clockToMs(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const parts = value.trim().split(":");
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return undefined;
  const n = parts.map(Number);
  if (n.slice(1).some((v) => v > 59)) return undefined;
  return (n.length === 3 ? n[0] * 3600 + n[1] * 60 + n[2] : n[0] * 60 + n[1]) * 1000;
}

/** A check passes when more than half of the runs that answered say it is met; a tie is not a pass. */
export function voteChecks(runs: CheckAnswer[][]): VotedCheck[] {
  return CHECKLIST.map((c, i) => {
    const answers = runs.map((r) => r[i]);
    const yes = answers.filter((a) => a.met);
    const met = yes.length * 2 > answers.length;
    const hinted = met && yes.filter((a) => a.hinted).length * 2 > yes.length;
    // The shown quote comes from the first run that agrees with the voted hint status, so quote and hint never disagree.
    const shown = met ? yes.find((a) => a.hinted === hinted) : undefined;
    return { id: c.id, met, hinted, quote: shown?.quote ?? "", atMs: shown?.atMs, votes: yes.length, runs: answers.length };
  });
}

/**
 * Dimension score from its five checks. A pass that came after an interviewer hint counts half.
 * None met is 1; otherwise 1 + 0.8 per point, rounded, and at least 2: 1 point 2, 2 points 3, 3 points 3, 4 points 4, 5 points 5.
 */
export function scoreDimension(checks: readonly VotedCheck[]): number {
  const points = checks.reduce((sum, c) => sum + (c.met ? (c.hinted ? 0.5 : 1) : 0), 0);
  return points === 0 ? 1 : Math.min(5, Math.max(2, 1 + Math.round(points * 0.8)));
}

// The written hire rule. The bar is the overall score a level must reach for "lean_hire". "hire" needs half a point
// more and no core area more than one point under the bar. Lean no hire is up to half a point under the bar.
export const BAR: Record<InterviewLevel, number> = { Junior: 2.5, "Mid-level": 3, Senior: 3.5, Staff: 4 };
export const CORE_AREAS: readonly Dimension[] = ["Requirements & Scope", "High-Level Architecture", "Tradeoffs & Reasoning", "Deep Dives"];

export function decideHire(level: InterviewLevel, scores: Record<Dimension, number>, overall: number): { decision: HireDecision; reason: string } {
  const bar = BAR[level];
  const floor = bar - 1;
  const low = CORE_AREAS.filter((d) => scores[d] < floor);
  const facts = `Overall ${overall} against the ${level} bar of ${bar}`;
  if (overall >= bar + 0.5 && low.length === 0) {
    return { decision: "hire", reason: `${facts}: at least ${bar + 0.5} for hire, and no core area under ${floor}.` };
  }
  if (overall >= bar) {
    const why = low.length
      ? `hire also needs every core area at ${floor} or more, but ${low.map((d) => `${d} scored ${scores[d]}`).join(" and ")}`
      : `hire needs ${bar + 0.5}`;
    return { decision: "lean_hire", reason: `${facts}, which reaches lean hire; ${why}.` };
  }
  if (overall >= bar - 0.5) return { decision: "lean_no_hire", reason: `${facts}: under the bar by no more than 0.5.` };
  return { decision: "no_hire", reason: `${facts}: more than 0.5 under the bar.` };
}

export const hireDecision = (level: InterviewLevel, scores: Record<Dimension, number>, overall: number): HireDecision =>
  decideHire(level, scores, overall).decision;

const STEPS: readonly HireDecision[] = ["no_hire", "lean_no_hire", "lean_hire", "hire"];

/**
 * High when every run's own hire call agrees, medium when they differ by one step, low otherwise. A run that failed
 * (an empty chair) lowers it one step more.
 */
export function confidenceFrom(runDecisions: readonly HireDecision[], attempted: number): HireConfidence {
  const steps = runDecisions.map((d) => STEPS.indexOf(d));
  const spread = Math.max(...steps) - Math.min(...steps);
  const level = spread === 0 ? 2 : spread === 1 ? 1 : 0;
  const lowered = Math.max(0, level - (runDecisions.length < attempted ? 1 : 0));
  return (["low", "medium", "high"] as const)[lowered];
}

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export type Scored = Pick<JudgeReport, "dimensions" | "overallScore"> & {
  decision: HireDecision;
  /** Why the written rule gave this call, for the coaching write-up. */
  reason: string;
  confidence: HireConfidence;
  checks: VotedCheck[];
  runs: { attempted: number; succeeded: number; answers: CheckAnswer[][] };
};

function scoresOf(voted: VotedCheck[]) {
  const scores = {} as Record<Dimension, number>;
  for (const name of RUBRIC_DIMENSIONS) {
    scores[name] = scoreDimension(voted.filter((_, i) => CHECKLIST[i].dimension === name));
  }
  const overall = Math.round((RUBRIC_DIMENSIONS.reduce((sum, d) => sum + scores[d], 0) / RUBRIC_DIMENSIONS.length) * 10) / 10;
  return { scores, overall };
}

/** The hire call one run would have given on its own, for the spread that sets confidence. */
function decisionOfRun(level: InterviewLevel, run: CheckAnswer[]): HireDecision {
  const { scores, overall } = scoresOf(voteChecks([run]));
  return hireDecision(level, scores, overall);
}

/** Maps the runs' answers to the saved score, hire call and confidence. At least two runs must have answered. */
export function scoreChecklist(level: InterviewLevel, answers: CheckAnswer[][], attempted: number): Scored {
  if (answers.length < 2) throw new Error(`Only ${answers.length} of ${attempted} scoring runs answered; at least two are needed.`);
  const voted = voteChecks(answers);
  const { scores, overall } = scoresOf(voted);
  const hire = decideHire(level, scores, overall);
  const dimensions = RUBRIC_DIMENSIONS.map((name) => ({
    name,
    score: scores[name],
    observations: CHECKLIST.flatMap((c, i) => {
      if (c.dimension !== name) return [];
      const v = voted[i];
      return v.met
        ? [`Seen${v.atMs !== undefined ? ` at ${clock(v.atMs)}` : ""}${v.hinted ? " after an interviewer hint" : ""}: ${c.text} "${v.quote}"`]
        : [`Not seen: ${c.text}`];
    }),
  }));
  return {
    dimensions,
    overallScore: overall,
    decision: hire.decision,
    reason: hire.reason,
    confidence: confidenceFrom(answers.map((a) => decisionOfRun(level, a)), attempted),
    checks: voted,
    runs: { attempted, succeeded: answers.length, answers },
  };
}
