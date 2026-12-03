import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listInterviewSummaries } from "../../electron/interviewIndex";
import type { JudgeReport } from "../../src/entities/recording/model/types";
import { activeElapsedMs } from "../../src/features/recorder/model/clock";
import { runJudge } from "../../src/features/judge";
import type { RecordingSession } from "../../src/entities/recording/model/types";
import {
  assertDisplayableFeedback,
  hasHireCall,
  parseInterviewFeedback,
  RUBRIC_VERSION,
} from "../../src/features/interviews/model/feedback";
import { CHECKLIST } from "../../src/features/interviews/model/checklist";
import { summarizeInterviews } from "../../src/features/interviews/model/summary";
import { assembleTranscript, audioOnlySegments, audioToSessionMs } from "../../src/features/interviews/model/transcript";

// Intent source: approved SYST-34 piece 2 checks - unit tests own transcript assembly on one
// pause-free clock, feedback parsing including an old report, and dashboard counts.

const T0 = Date.parse("2026-12-01T18:00:00.000Z");
const minute = 60_000;

describe("session clock", () => {
  // A 40-minute practice that was paused for 5 minutes after the first 2.
  const paused = { startedAtMs: T0, totalPausedMs: 5 * minute };

  it("leaves a closed pause out of every later time", () => {
    expect(activeElapsedMs(paused, T0 + 12 * minute)).toBe(7 * minute);
  });

  it("holds still while a pause is open", () => {
    const open = { startedAtMs: T0, pausedAtMs: T0 + 2 * minute, totalPausedMs: 0 };
    expect(activeElapsedMs(open, T0 + 9 * minute)).toBe(2 * minute);
  });
});

describe("transcript assembly", () => {
  const messages = [
    { role: "user" as const, text: "  Who are the users?  ", timestamp: "t", elapsedMs: 95_400, source: "text" as const },
    { role: "assistant" as const, text: "Shoppers on web and mobile.", timestamp: "t", elapsedMs: 97_000, source: "text" as const },
    { role: "user" as const, text: "Let me dictate this part.", timestamp: "t", elapsedMs: 400_000, source: "voice" as const },
  ];
  const captions = [
    { role: "assistant" as const, text: "Walk me through checkout.", startMs: 200_000, endMs: 206_500 },
    { role: "user" as const, text: "First the cart service", startMs: 210_000, endMs: 216_000 },
    { role: "assistant" as const, text: "Go on, and tell me about stock", startMs: 220_000, endMs: 224_000, interrupted: true },
    { role: "user" as const, text: "   ", startMs: 230_000, endMs: 231_000 },
  ];

  it("merges typed, dictated and Speak turns in time order with how each was said", () => {
    const turns = assembleTranscript(messages, captions);
    expect(turns.map((t) => [t.startMs, t.source, t.role])).toEqual([
      [95_400, "text", "user"],
      [97_000, "text", "assistant"],
      [200_000, "speak", "assistant"],
      [210_000, "speak", "user"],
      [220_000, "speak", "assistant"],
      [400_000, "voice", "user"],
    ]);
    expect(turns[0].text).toBe("Who are the users?");
    expect(turns[4].interrupted).toBe(true);
    expect(turns[3].endMs).toBe(216_000);
  });
});

const rawFeedback = {
  decision: "lean_no_hire",
  confidence: "high",
  summary: "You never reached an end-to-end flow.",
  dimensions: [
    "Requirements & Scope",
    "Problem Navigation",
    "High-Level Architecture",
    "Tradeoffs & Reasoning",
    "Deep Dives",
    "Scalability",
    "Data & API Design",
    "Communication",
  ].map((name) => ({ name, score: 3, observations: [`Evidence for ${name} at 1:35.`] })),
  overallScore: 2.5,
  takeaways: [
    {
      title: "Follow the framework",
      detail: "You spent long on field types.",
      moments: [{ at: "31:08", label: "Cache drawn" }, { atMs: 33_000 }, { at: "soon" }],
    },
  ],
  doDifferently: [
    {
      title: "Walk the buyer flow first",
      whatHappened: "Entities came before the flow.",
      example: "Shopper loads PLP, adds to cart, checks out.",
      drill: "Redo it in eight minutes.",
      moments: [{ at: "11:51", label: "Entities" }],
    },
  ],
  keepDoing: [{ title: "Matched rendering to page", detail: "SSR for SEO pages.", moments: [] }],
};

describe("recorded audio next to the transcript", () => {
  // The recording was suspended for a Speak session from 10:00 to 15:00 on the session clock.
  const gaps = [{ startMs: 10 * minute, endMs: 15 * minute }];

  it("puts audio time back on the session clock after a suspended span", () => {
    expect(audioToSessionMs(9 * minute, gaps)).toBe(9 * minute);
    expect(audioToSessionMs(10 * minute, gaps)).toBe(15 * minute);
    expect(audioToSessionMs(12 * minute, gaps)).toBe(17 * minute);
  });

  it("drops audio that repeats a dictated turn and keeps narration outside it", () => {
    const turns = [
      { role: "user" as const, text: "What scale?", startMs: 21 * minute, endMs: 21 * minute, source: "voice" as const, spokenFromMs: 20 * minute + 40_000 },
    ];
    const segments = [
      { startMs: 3 * minute, endMs: 3 * minute + 20_000, text: "Let me think about the data model." },
      { startMs: 15 * minute + 45_000, endMs: 16 * minute, text: "What scale?" },
    ];
    expect(audioOnlySegments(segments, turns, gaps).map((s) => [s.startMs, s.text])).toEqual([
      [3 * minute, "Let me think about the data model."],
    ]);
  });
});

describe("narration beside a dictated turn", () => {
  const turns = [
    { role: "user" as const, text: "What scale are we at?", startMs: 2 * minute, endMs: 2 * minute, source: "voice" as const, spokenFromMs: 2 * minute - 5000 },
  ];

  it("keeps narration spoken in the same seconds as a dictation, because its words differ", () => {
    const segments = [{ startMs: 2 * minute - 4000, endMs: 2 * minute - 1000, text: "I will sketch the cache next." }];
    expect(audioOnlySegments(segments, turns).map((s) => s.text)).toEqual(["I will sketch the cache next."]);
  });

  it("drops a repeat of the dictated words even when the transcriber placed it several seconds off", () => {
    const segments = [{ startMs: 2 * minute + 8000, endMs: 2 * minute + 11000, text: "what scale are we at" }];
    expect(audioOnlySegments(segments, turns)).toEqual([]);
  });
});

describe("feedback parsing", () => {
  const context = { sessionId: "s1", model: "m", judgedAt: "2026-12-01T19:00:00.000Z", level: "Mid-level" as const };

  it("reads a version 2 report and keeps the old fields for the old dialog", () => {
    const report = parseInterviewFeedback(rawFeedback, context);
    expect(report.decision).toBe("lean_no_hire");
    expect(report.reportVersion).toBe(2);
    expect(report.rubricVersion).toBe(RUBRIC_VERSION);
    expect(RUBRIC_VERSION).toBe("2");
    expect(report.level).toBe("Mid-level");
    expect(report.takeaways?.[0].moments).toEqual([{ atMs: 31 * 60_000 + 8_000, label: "Cache drawn" }, { atMs: 33_000, label: "" }]);
    expect(report.improvements).toEqual([
      "Walk the buyer flow first: Entities came before the flow. Next time: Shopper loads PLP, adds to cart, checks out.",
    ]);
    expect(report.strengths).toEqual(["Matched rendering to page: SSR for SEO pages."]);
    expect(report.overallScore).toBe(2.5);
  });

  it("refuses an answer with no hire call so the page can offer Try again", () => {
    expect(() => parseInterviewFeedback({ ...rawFeedback, decision: "maybe" }, context)).toThrow(/hire call/);
  });

  it("refuses an answer with a missing score, a made-up confidence or fewer than eight dimensions", () => {
    const [first, ...rest] = rawFeedback.dimensions;
    expect(() => parseInterviewFeedback({ ...rawFeedback, dimensions: [{ ...first, score: undefined }, ...rest] }, context)).toThrow(/dimension 1/);
    expect(() => parseInterviewFeedback({ ...rawFeedback, confidence: undefined }, context)).toThrow(/confidence/);
    expect(() => parseInterviewFeedback({ ...rawFeedback, dimensions: rest }, context)).toThrow(/eight/);
    expect(() => parseInterviewFeedback({ ...rawFeedback, takeaways: undefined }, context)).toThrow(/takeaways/);
  });

  it("refuses repeated or unknown rubric dimensions and a dimension with no observations", () => {
    const [first, second, ...rest] = rawFeedback.dimensions;
    expect(() => parseInterviewFeedback({ ...rawFeedback, dimensions: [first, { ...second, name: first.name }, ...rest] }, context)).toThrow(/each appear once/);
    expect(() => parseInterviewFeedback({ ...rawFeedback, dimensions: [{ ...first, name: "Vibes" }, second, ...rest] }, context)).toThrow(/each appear once/);
    expect(() => parseInterviewFeedback({ ...rawFeedback, dimensions: [{ ...first, observations: [" "] }, second, ...rest] }, context)).toThrow(/no observations/);
  });

  it("refuses a ninth, unrecognised dimension even when all eight rubric names appear", () => {
    const extra = { name: "Vibes", score: 3, observations: ["x"] };
    expect(() => parseInterviewFeedback({ ...rawFeedback, dimensions: [...rawFeedback.dimensions, extra] }, context)).toThrow(/eight/);
  });

  it("refuses a saved version 2 report that lost its hire call, blank observations or another interview's identity", () => {
    const saved = parseInterviewFeedback(rawFeedback, context);
    const who = { sessionId: context.sessionId, level: context.level };
    expect(() => assertDisplayableFeedback(saved, who)).not.toThrow();
    expect(() => assertDisplayableFeedback({ ...saved, decision: undefined }, who)).toThrow(/hire call/);
    expect(() => assertDisplayableFeedback({ ...saved, decision: "maybe" as never }, who)).toThrow(/hire call/);
    const [first, ...rest] = saved.dimensions;
    expect(() => assertDisplayableFeedback({ ...saved, dimensions: [{ ...first, observations: ["fine", " "] }, ...rest] }, who)).toThrow(/blank observation/);
    expect(() => assertDisplayableFeedback(saved, { ...who, sessionId: "another" })).toThrow(/different interview/);
    expect(() => assertDisplayableFeedback(saved, { ...who, level: context.level === "Senior" ? "Junior" : "Senior" })).toThrow(/different interview/);
  });

  it("refuses a saved report whose nested entries would crash the page", () => {
    const saved = parseInterviewFeedback(rawFeedback, context);
    expect(() => assertDisplayableFeedback({ ...saved, takeaways: [null as never] })).toThrow(/takeaways/);
    expect(() => assertDisplayableFeedback({ ...saved, keepDoing: [{ title: "x", detail: "y" } as never] })).toThrow(/moment/);
  });

  it("checks a saved report before the page draws it, and lets a pre-interview report through", () => {
    const saved = parseInterviewFeedback(rawFeedback, context);
    expect(() => assertDisplayableFeedback(saved)).not.toThrow();
    expect(() => assertDisplayableFeedback({ ...saved, dimensions: [] })).toThrow(/eight/);
    expect(() => assertDisplayableFeedback({ ...saved, summary: "" })).toThrow(/summary/);
    const old: JudgeReport = { sessionId: "old", model: "m", judgedAt: "t", dimensions: [], overallScore: 3, strengths: [], improvements: [] };
    expect(() => assertDisplayableFeedback(old)).not.toThrow();
  });

  it("tells an old judge report from a new one", () => {
    const old: JudgeReport = {
      sessionId: "old",
      model: "m",
      judgedAt: "2026-10-01T00:00:00.000Z",
      dimensions: [],
      overallScore: 3,
      strengths: ["Clear"],
      improvements: ["Estimate load"],
    };
    expect(hasHireCall(old)).toBe(false);
    expect(hasHireCall(parseInterviewFeedback(rawFeedback, context))).toBe(true);
  });
});

describe("Judge routing", () => {
  const session: RecordingSession = {
    schemaVersion: "1.4",
    app: "system-design-ai",
    sessionId: "s1",
    canvasId: "c1",
    canvasName: "Design a store",
    startedAt: "2026-12-01T18:00:00.000Z",
    endedAt: "2026-12-01T18:40:00.000Z",
    durationMs: 40 * minute,
    eventCount: 0,
    events: [],
    finalScene: { elements: [] },
  };

  afterEach(() => vi.unstubAllGlobals());

  function answerWith(json: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(json) } }] }), { status: 200 })),
    );
  }

  it("reads an interview answer as version 2 and a plain recording's answer as the old report", async () => {
    // Through the real chat client: the checklist runs get checks nobody met; the write-up gets prose only.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const checklist = JSON.parse(init.body).messages[0].content.includes("against a checklist");
        const content = checklist ? { checks: CHECKLIST.map((c) => ({ id: c.id, met: false, quote: "" })) } : rawFeedback;
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 });
      }),
    );
    const fresh = await runJudge("k", "m", { ...session, kind: "interview", interview: { questionTitle: "t", question: "q", level: "Senior", mode: "typed" } }, () => undefined);
    expect(fresh.decision).toBe("no_hire");
    expect(fresh.reportVersion).toBe(2);
    expect(fresh.level).toBe("Senior");

    answerWith({ dimensions: rawFeedback.dimensions, overallScore: 3, strengths: ["Clear"], improvements: ["Estimate load"] });
    const plain = await runJudge("k", "m", session, () => undefined);
    expect(plain.decision).toBeUndefined();
    expect(plain.strengths).toEqual(["Clear"]);
  });
});

describe("dashboard counts", () => {
  const row = (decision: "hire" | "lean_no_hire" | undefined, durationMs: number) => ({
    sessionId: String(Math.random()),
    canvasId: "c",
    questionTitle: "q",
    startedAt: "2026-12-01T18:00:00.000Z",
    durationMs,
    level: "Senior" as const,
    mode: "typed" as const,
    ...(decision ? { decision } : {}),
  });

  it("counts practices, rounded minutes and each hire call; unscored interviews count as practices only", () => {
    const stats = summarizeInterviews([row("lean_no_hire", 40 * minute), row("hire", 25 * minute + 40_000), row(undefined, 5 * minute)]);
    expect(stats).toEqual({
      count: 3,
      minutes: 71,
      decisions: { no_hire: 0, lean_no_hire: 1, lean_hire: 0, hire: 1 },
    });
  });

  it("is empty with no interviews", () => {
    expect(summarizeInterviews([]).count).toBe(0);
  });
});

describe("interview scan across canvases", () => {
  let root: string | undefined;
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  async function put(canvas: string, name: string, value: unknown) {
    const dir = path.join(root!, canvas, "recordings");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, name), typeof value === "string" ? value : JSON.stringify(value));
  }

  const interview = (id: string, startedAt: string, level: string) => ({
    schemaVersion: "1.4",
    sessionId: id,
    startedAt,
    durationMs: 40 * minute,
    kind: "interview",
    interview: { questionTitle: `Q ${id}`, question: "Design it", level, mode: "speak" },
  });

  it("lists interviews newest first with their hire call, and skips plain recordings and unreadable files", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "sdp-interviews-"));
    await put("a", "i1.json", interview("i1", "2026-11-30T10:00:00.000Z", "Mid-level"));
    await put("a", "i1.judge.json", parseInterviewFeedback(rawFeedback, { sessionId: "i1", model: "m", judgedAt: "t", level: "Mid-level" }));
    await put("a", "plain.json", { schemaVersion: "1.3", sessionId: "plain", startedAt: "2026-12-01T10:00:00.000Z" });
    await put("b", "i2.json", interview("i2", "2026-12-01T09:00:00.000Z", "Staff"));
    await put("b", "i2.judge.json", { sessionId: "i2", dimensions: [], overallScore: 3 });
    await put("b", "broken.json", "{not json");

    const rows = await listInterviewSummaries(root);
    expect(rows.interviews.map((r) => [r.sessionId, r.canvasId, r.level, r.decision])).toEqual([
      ["i2", "b", "Staff", undefined],
      ["i1", "a", "Mid-level", "lean_no_hire"],
    ]);
  });

  it("returns an empty list when nothing has been saved yet", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "sdp-interviews-"));
    const missing = path.join(root, "never-created");
    expect(await listInterviewSummaries(missing)).toEqual({ interviews: [], unreadable: 0 });
  });

  it("says so when the history folder cannot be read, instead of listing nothing", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "sdp-interviews-"));
    const notAFolder = path.join(root, "canvases");
    await writeFile(notAFolder, "not a folder");
    await expect(listInterviewSummaries(notAFolder)).rejects.toThrow(/could not be read/);
  });

  it("does not list a file whose name or canvas disagrees with the identity inside it", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "sdp-interviews-"));
    await put("a", "copy.json", interview("i1", "2026-11-30T10:00:00.000Z", "Mid-level"));
    await put("a", "i3.json", { ...interview("i3", "2026-11-30T10:00:00.000Z", "Mid-level"), canvasId: "other" });
    await put("a", "i4.json", { ...interview("i4", "2026-11-30T10:00:00.000Z", "Mid-level"), canvasId: "a" });
    expect((await listInterviewSummaries(root)).interviews.map((r) => r.sessionId)).toEqual(["i4"]);
  });

  it("counts a canvas whose recordings folder cannot be read and still lists the others", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "sdp-interviews-"));
    await put("a", "i1.json", interview("i1", "2026-11-30T10:00:00.000Z", "Mid-level"));
    await mkdir(path.join(root, "b"), { recursive: true });
    await writeFile(path.join(root, "b", "recordings"), "a file where a folder should be");
    await mkdir(path.join(root, "c"), { recursive: true });
    const list = await listInterviewSummaries(root);
    expect(list.interviews.map((r) => r.sessionId)).toEqual(["i1"]);
    expect(list.unreadable).toBe(1);
  });

  it("shows no hire call for a report the feedback page could not open", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "sdp-interviews-"));
    await put("a", "i1.json", interview("i1", "2026-11-30T10:00:00.000Z", "Mid-level"));
    const good = parseInterviewFeedback(rawFeedback, { sessionId: "i1", model: "m", judgedAt: "t", level: "Mid-level" });
    await put("a", "i1.judge.json", { ...good, takeaways: [null] });
    expect((await listInterviewSummaries(root)).interviews[0].decision).toBeUndefined();
  });
});
