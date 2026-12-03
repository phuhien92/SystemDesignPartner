import { describe, expect, it } from "vitest";
import type { RecordingSession } from "../../src/entities/recording/model/types";
import { buildBoardSummary, buildJudgePrompt } from "../../src/features/judge/api/buildJudgePrompt";
import { runJudge, type Chat } from "../../src/features/judge/lib/runJudge";
import {
  CHECKLIST,
  hireDecision,
  parseRunAnswer,
  scoreChecklist,
  voteChecks,
  type CheckAnswer,
  type Dimension,
} from "../../src/features/interviews/model/checklist";
import { assertDisplayableFeedback, RUBRIC_DIMENSIONS, RUBRIC_VERSION } from "../../src/features/interviews/model/feedback";
import { REFERENCES, referenceSession, type Reference } from "./reference/references";

// Intent source: approved SYST-51 plan - the judge sees the board as connections, answers yes/no checks, runs three
// times with a 2-of-3 vote, and a written rule per level (not the model) sets the hire call.

const writeup = {
  summary: "The checklist decided it.",
  takeaways: [{ title: "Flow", detail: "Drawn first.", moments: [] }],
  doDifferently: [{ title: "Numbers", whatHappened: "None.", example: "1,200 a second.", drill: "Redo.", moments: [] }],
  keepDoing: [{ title: "Board", detail: "Clear.", moments: [] }],
};

/** A model that answers the checklist from a reference's hand-set checks and the write-up with fixed text. */
function scriptedModel(ref: Reference, flip: (run: number, id: string) => boolean = () => false): { chat: Chat; calls: () => number } {
  let run = 0;
  let calls = 0;
  const chat: Chat = async (_k, _m, messages) => {
    calls++;
    if (!messages[0].content.includes("against a checklist")) return JSON.stringify(writeup);
    const mine = run++;
    return JSON.stringify({
      checks: CHECKLIST.map((c) => {
        const met = ref.met.includes(c.id) !== flip(mine, c.id);
        return { id: c.id, quote: met ? `said ${c.id}` : "", at: met ? "01:05" : "", hinted: met && ref.hinted.includes(c.id), met };
      }),
    });
  };
  return { chat, calls: () => calls };
}

describe("the board as a connection list", () => {
  const board = (extra: Partial<RecordingSession["finalScene"]> = {}): RecordingSession => ({
    ...(referenceSession(REFERENCES[0]) as RecordingSession),
    ...{ finalScene: { elements: [], ...extra } },
  });

  it("lists each box with its label, each arrow as from -> to, and leaves out the question text", () => {
    const text = buildBoardSummary(referenceSession(REFERENCES[0]));
    expect(text).toContain('B1 rectangle "Client"');
    expect(text).toContain('B2 rectangle "Load balancer"');
    expect(text).toContain('B1 "Client" -> B2 "Load balancer"');
    expect(text).toContain('B3 "Web service" -> B8 "Search index"');
    expect(text).not.toContain("ten million shoppers");
  });

  it("names an arrow end that is not attached, skips deleted shapes and keeps loose notes", () => {
    const text = buildBoardSummary(
      board({
        elements: [
          { id: "a", type: "rectangle", x: 0, y: 0, width: 1, height: 1 },
          { id: "b", type: "rectangle", x: 0, y: 0, width: 1, height: 1, isDeleted: true },
          { id: "ta", type: "text", x: 0, y: 0, text: "API", containerId: "a" },
          { id: "n", type: "text", x: 5, y: 6, text: "p99 < 200ms" },
          { id: "r", type: "arrow", x: 0, y: 0, startBinding: { elementId: "a", focus: 0, gap: 0 }, endBinding: null },
        ],
      } as never),
    );
    expect(text).toContain('B1 "API" -> (unattached)');
    expect(text).not.toContain("B2");
    expect(text).toContain('"p99 < 200ms" at (5, 6)');
  });

  it("summarises a long timeline every five minutes instead of cutting the middle", () => {
    const events = Array.from({ length: 300 }, (_, i) => ({
      seq: i + 1,
      elapsedMs: i * 10_000,
      action: "element_created" as const,
      summary: i === 150 ? 'Created text "Redis cache" at (1, 2)' : "Created rectangle",
    }));
    const [, user] = buildJudgePrompt({ ...referenceSession(REFERENCES[0]), events });
    expect(user.content).toContain("summarized every 5 minutes");
    expect(user.content).toContain("25:00-30:00: 30 element_created; Created text \"Redis cache\" at (1, 2)");
    expect(user.content).toContain("   1  00:00");
    expect(user.content).toContain(" 300  49:50");
  });

  it("asks the checklist without the level and writes no score or hire call into the questions", () => {
    const [system, user] = buildJudgePrompt(referenceSession(REFERENCES[0]));
    expect(user.content).not.toContain("Candidate Level");
    for (const c of CHECKLIST) expect(system.content).toContain(`${c.id}: ${c.text}`);
    expect(system.content).not.toContain('"decision"');
  });
});

describe("checklist scoring", () => {
  const answer = (met: string[], hinted: string[] = []): CheckAnswer[] =>
    CHECKLIST.map((c) => ({ id: c.id, met: met.includes(c.id), hinted: hinted.includes(c.id), quote: met.includes(c.id) ? "q" : "" }));

  it("passes a check only on more than half of the runs that answered, and a tie is not a pass", () => {
    const one = ["req-functional"];
    const two = ["req-functional", "req-quality"];
    const voted = voteChecks([answer(two), answer(["req-quality"]), answer([])]);
    expect(voted.find((c) => c.id === "req-functional")).toMatchObject({ met: false, votes: 1, runs: 3 });
    expect(voted.find((c) => c.id === "req-quality")).toMatchObject({ met: true, votes: 2, runs: 3 });
    const voted2 = voteChecks([answer(two), answer(one), answer(one)]);
    expect(voted2.find((c) => c.id === "req-functional")).toMatchObject({ met: true, votes: 3 });
    expect(voted2.find((c) => c.id === "req-quality")).toMatchObject({ met: false, votes: 1 });
    expect(voteChecks([answer(one), answer([])]).find((c) => c.id === "req-functional")?.met).toBe(false);
  });

  it("treats a met check with no quote as not seen", () => {
    const parsed = parseRunAnswer({ checks: [{ id: "req-functional", met: true, quote: "  ", at: "01:00" }] });
    expect(parsed.find((c) => c.id === "req-functional")?.met).toBe(false);
    expect(() => parseRunAnswer({ checks: [{ id: "nope", met: true, quote: "x" }] })).toThrow(/no known check ids/);
  });

  it("applies the written hire rule for each level to the same scores", () => {
    const flat = (n: number) => Object.fromEntries(RUBRIC_DIMENSIONS.map((d) => [d, n])) as Record<Dimension, number>;
    // All fours: mean 4. Hire at Senior (bar 4), not at Staff (bar 4.4), lean_hire one step (0.6) under it.
    expect(hireDecision("Senior", flat(4))).toBe("hire");
    expect(hireDecision("Staff", flat(4))).toBe("lean_hire");
    expect(hireDecision("Junior", flat(3))).toBe("hire");
    expect(hireDecision("Mid-level", flat(3))).toBe("lean_hire");
    expect(hireDecision("Senior", flat(3))).toBe("lean_no_hire");
    expect(hireDecision("Staff", flat(2))).toBe("no_hire");
    // A high mean cannot hire past a weak spot: a 2 anywhere, or Senior's tradeoffs below 3.
    expect(hireDecision("Mid-level", { ...flat(5), Scalability: 2 })).toBe("lean_hire");
    expect(hireDecision("Senior", { ...flat(5), "Tradeoffs & Reasoning": 2 })).toBe("lean_hire");
  });

  it("lowers confidence as runs disagree or fail", () => {
    const base = ["req-functional", "req-quality", "nav-order"];
    const all = (runs: CheckAnswer[][]) => scoreChecklist("Mid-level", voteChecks(runs), 3).confidence;
    expect(all([answer(base), answer(base), answer(base)])).toBe("high");
    // Four of forty checks split (10%): medium. Ten split (25%): low.
    const split = (n: number) => answer([...base, ...CHECKLIST.slice(10, 10 + n).map((c) => c.id)]);
    expect(all([split(4), answer(base), answer(base)])).toBe("medium");
    expect(all([split(10), answer(base), answer(base)])).toBe("low");
    expect(scoreChecklist("Mid-level", voteChecks([answer(base), answer(base)]), 3).confidence).toBe("medium");
    expect(scoreChecklist("Mid-level", voteChecks([answer(base)]), 3).confidence).toBe("low");
  });
});

describe.each(REFERENCES.map((r) => [r.name, r] as const))("reference interview: %s", (_name, ref) => {
  it("scores to its hand-set dimension scores and hire call with a unanimous model", async () => {
    const { chat, calls } = scriptedModel(ref);
    const report = await runJudge("k", "m", referenceSession(ref), () => undefined, chat);
    expect(report.dimensions.map((d) => d.score)).toEqual(ref.scores);
    expect(report.decision).toBe(ref.decision);
    expect(report.confidence).toBe("high");
    expect(report.runs).toEqual({ attempted: 3, succeeded: 3 });
    expect(calls()).toBe(4);
    expect(report.rubricVersion).toBe(RUBRIC_VERSION);
    assertDisplayableFeedback(report, { sessionId: referenceSession(ref).sessionId, level: ref.level });
  });

  it("keeps the same hire call when one run in three disagrees on several checks", async () => {
    const { chat } = scriptedModel(ref, (run, id) => run === 1 && CHECKLIST.findIndex((c) => c.id === id) % 3 === 0);
    const report = await runJudge("k", "m", referenceSession(ref), () => undefined, chat);
    expect(report.dimensions.map((d) => d.score)).toEqual(ref.scores);
    expect(report.decision).toBe(ref.decision);
    expect(report.confidence).not.toBe("high");
  });
});

describe("runJudge on an interview", () => {
  it("votes over the runs that answered and says so when one fails", async () => {
    const ref = REFERENCES[2];
    const inner = scriptedModel(ref).chat;
    let n = 0;
    const chat: Chat = async (...args) => {
      if (args[2][0].content.includes("against a checklist") && n++ === 0) throw new Error("rate limited");
      return inner(...args);
    };
    const report = await runJudge("k", "m", referenceSession(ref), () => undefined, chat);
    expect(report.runs).toEqual({ attempted: 3, succeeded: 2 });
    expect(report.confidence).toBe("medium");
    expect(report.decision).toBe(ref.decision);
  });

  it("fails loudly when no run gives a usable answer, and when the write-up is not JSON", async () => {
    const ref = REFERENCES[0];
    const bad: Chat = async () => "not json";
    await expect(runJudge("k", "m", referenceSession(ref), () => undefined, bad)).rejects.toThrow(/None of the 3 scoring runs/);
    const inner = scriptedModel(ref).chat;
    const noWriteup: Chat = async (...args) => (args[2][0].content.includes("against a checklist") ? inner(...args) : "oops");
    await expect(runJudge("k", "m", referenceSession(ref), () => undefined, noWriteup)).rejects.toThrow();
  });

  it("ignores a hire call or score the model volunteers in the write-up", async () => {
    const ref = REFERENCES[1];
    const inner = scriptedModel(ref).chat;
    const chat: Chat = async (...args) =>
      args[2][0].content.includes("against a checklist") ? inner(...args) : JSON.stringify({ ...writeup, decision: "hire", overallScore: 5 });
    const report = await runJudge("k", "m", referenceSession(ref), () => undefined, chat);
    expect(report.decision).toBe("no_hire");
    expect(report.overallScore).toBe(1.5);
  });

  it("writes observations with the quote, time and any hint, and 'Not seen' otherwise", async () => {
    const ref = REFERENCES[4];
    const report = await runJudge("k", "m", referenceSession(ref), () => undefined, scriptedModel(ref).chat);
    const req = report.dimensions[0].observations;
    expect(req).toContain('Seen at 01:05 after an interviewer hint: Turned the interviewer\'s numbers into a rough QPS, storage or bandwidth estimate (order of magnitude is enough). "said req-estimates"');
    const diagramFirst = await runJudge("k", "m", referenceSession(REFERENCES[1]), () => undefined, scriptedModel(REFERENCES[1]).chat);
    expect(diagramFirst.dimensions[0].observations[0]).toMatch(/^Not seen: /);
  });

  it("still opens a version 1 report that has no checks", () => {
    expect(() =>
      assertDisplayableFeedback({ sessionId: "s", model: "m", judgedAt: "t", dimensions: [], overallScore: 3, strengths: [], improvements: [] }),
    ).not.toThrow();
  });
});
