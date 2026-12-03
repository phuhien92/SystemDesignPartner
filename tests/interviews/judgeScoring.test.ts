import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordingSession } from "../../src/entities/recording/model/types";
import { Recorder } from "../../src/features/recorder/model/Recorder";
import { buildBoardSummary, buildJudgePrompt, buildWriteupPrompt, candidateEvidence } from "../../src/features/judge/api/buildJudgePrompt";
import { runJudge, type Chat } from "../../src/features/judge/lib/runJudge";
import {
  CHECKLIST,
  confidenceFrom,
  decideHire,
  hireDecision,
  parseRunAnswer,
  scoreChecklist,
  voteChecks,
  type CheckAnswer,
  type Dimension,
} from "../../src/features/interviews/model/checklist";
import { assertDisplayableFeedback, parseInterviewFeedback, RUBRIC_DIMENSIONS } from "../../src/features/interviews/model/feedback";
import { QUESTION_ELEMENT_ID } from "../../src/entities/interview";
import { REFERENCES } from "./reference";
import { firstSaid, scriptedModel, writeup } from "./reference/scripted";

// Intent source: the approved fair-scoring plan - the judge sees the board as connections, answers yes/no checks, runs three
// times with a 2-of-3 vote (two runs still count, fewer is an error), and a written rule per level, not the model,
// sets the hire call. A quote counts only if it is in the records the prompt shows.

describe("the board as a connection list", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const box = (id: string, x: number, label?: string) => [
    { id, type: "rectangle", x, y: 200, width: 160, height: 90, version: 1, isDeleted: false, boundElements: label ? [{ id: `${id}-t`, type: "text" }] : [] },
    ...(label ? [{ id: `${id}-t`, type: "text", x: x + 20, y: 230, text: label, containerId: id, version: 1, isDeleted: false }] : []),
  ];
  const arrow = (id: string, from: string | null, to: string | null, heads: { start?: string; end?: string }, extra: object[] = []) => [
    {
      id, type: "arrow", x: 0, y: 0, points: [[0, 0], [100, 0]], version: 1, isDeleted: false,
      startBinding: from ? { elementId: from, focus: 0, gap: 4 } : null,
      endBinding: to ? { elementId: to, focus: 0, gap: 4 } : null,
      startArrowhead: heads.start ?? null, endArrowhead: heads.end ?? null,
      boundElements: extra.length ? [{ id: `${id}-t`, type: "text" }] : [],
    },
    ...extra,
  ];

  // The app puts the question on the board before recording starts, so it has no creation event.
  const askedQuestion = { id: "q", type: "text", x: 100, y: 60, text: "Design an online store.", version: 1, isDeleted: false };

  /** Records the board through the real Recorder, as the app saves it. */
  async function recordBoard(elements: object[], initial: object[] = []): Promise<RecordingSession> {
    let saved: RecordingSession | undefined;
    vi.stubGlobal("window", { recordingAPI: { save: async (_c: string, s: RecordingSession) => (saved = s) } });
    const recorder = new Recorder();
    const scene = () => ({ elements: elements as never, appState: { theme: "light" } });
    await recorder.start("c1", "Board", { elements: initial as never, appState: {} }, false, "Design an online store.", { questionTitle: "Store", question: "Design an online store.", level: "Senior", mode: "typed" });
    recorder.recordChange(scene());
    await recorder.stop(scene());
    return saved!;
  }

  it("lists each box with its label, each arrow in its saved direction with its label, and leaves out the question", async () => {
    const session = await recordBoard([
      askedQuestion,
      ...box("c", 100, "Client"),
      ...box("g", 320, "Gateway"),
      ...box("d", 540, "Database"),
      { id: "n", type: "text", x: 700, y: 60, text: "p99 under 200ms", version: 1, isDeleted: false },
      ...arrow("a1", "c", "g", { end: "arrow" }, [{ id: "a1-t", type: "text", x: 0, y: 0, text: "HTTPS", containerId: "a1", version: 1, isDeleted: false }]),
      ...arrow("a2", "d", "g", { start: "arrow" }),
      ...arrow("a3", "g", "d", { start: "arrow", end: "arrow" }),
      ...arrow("a4", "c", "d", {}),
      ...arrow("a5", "g", "n", { end: "arrow" }),
      ...arrow("a6", "g", null, { end: "arrow" }),
    ], [askedQuestion]);
    const text = buildBoardSummary(session);
    expect(text).toContain('B1 rectangle "Client"');
    expect(text).toContain('B1 "Client" -> B2 "Gateway" [label: "HTTPS"]');
    // Saved from Database to Gateway with its head at the start: it points at Database.
    expect(text).toContain('B2 "Gateway" -> B3 "Database"\n');
    expect(text).toContain('B2 "Gateway" <-> B3 "Database"');
    expect(text).toContain('B1 "Client" -- B3 "Database"');
    expect(text).toContain('B2 "Gateway" -> N1 "p99 under 200ms"');
    expect(text).toContain('B2 "Gateway" -> (unattached)');
    expect(text).not.toContain("Design an online store");
  });

  it("lets a quote come from exactly what the prompt shows: a connection line or a timeline-only drawing, but never the question", async () => {
    const session = await recordBoard([
      askedQuestion,
      ...box("c", 100, "Client"),
      ...box("g", 320, "Gateway"),
      ...arrow("a1", "c", "g", { end: "arrow" }),
    ], [askedQuestion]);
    const evidence = candidateEvidence({ ...session, events: [...session.events, { seq: 99, elapsedMs: 61_000, action: "text_edited", summary: 'Edited text to "Redis cache"' }] });
    const answer = (quote: string) => ({ checks: CHECKLIST.map((c) => ({ id: c.id, met: c.id === "hla-flow", quote: c.id === "hla-flow" ? quote : "", hinted: false })) });
    const grounded = (quote: string) => parseRunAnswer(answer(quote), evidence).find((c) => c.id === "hla-flow")!;
    expect(grounded('B1 "Client" -> B2 "Gateway"').met).toBe(true);
    expect(grounded('Edited text to "Redis cache"')).toMatchObject({ met: true, atMs: 61_000 });
    expect(grounded("Design an online store").met).toBe(false);
    // The question is in its own section of the prompt and in neither the timeline nor the board.
    const afterQuestion = buildJudgePrompt(session)[1].content.split("## Event Timeline")[1];
    expect(afterQuestion).toContain("## Final Board");
    expect(afterQuestion).not.toContain("online store");
  });

  it("shows and accepts what the candidate typed in a later five-minute span, and not the question's own words", () => {
    const question = "Design an online store.";
    const typed = (seq: number, minute: number, words: string) => ({ seq, elapsedMs: minute * 60_000, action: "text_edited" as const, summary: `Edited text from "" to "${words}"` });
    const filler = (from: number, count: number, minute: number) =>
      Array.from({ length: count }, (_, i) => ({ seq: from + i, elapsedMs: (minute + i * 0.001) * 60_000, action: "element_moved" as const, summary: "Moved rectangle" }));
    // Seven typed notes spread over the middle: the summary quotes up to five per span, so a note in the last span is shown.
    const events = [
      ...filler(1, 50, 0),
      ...[1, 2, 3, 4, 5, 6].map((m, i) => typed(100 + i, m * 5 - 3, `note ${m} words`)),
      typed(120, 31, "late cache note"),
      { seq: 121, elapsedMs: 32 * 60_000, action: "text_edited" as const, elementId: "q", summary: `Edited text from "${question}" to "${question} Plus notes"` },
      ...filler(200, 150, 33),
    ];
    const asked = { id: "q", type: "text", x: 100, y: 60, text: `${question} Plus notes`, version: 2, isDeleted: false };
    const session = { ...REFERENCES[0].session, question, events, finalScene: { elements: [asked] } } as unknown as RecordingSession;
    const prompt = buildJudgePrompt(session)[1].content;
    const evidence = candidateEvidence(session);
    for (const words of ["note 1 words", "note 6 words", "late cache note"]) {
      expect(prompt).toContain(words);
      expect(evidence.some((l) => l.text.includes(words))).toBe(true);
    }
    // The note recorded at 31:00 sits under the 30:00-35:00 span, so its own time is printed beside it.
    expect(prompt).toContain('[31:00] Edited text from "" to "late cache note"');
    const cited = parseRunAnswer(
      { checks: CHECKLIST.map((c) => ({ id: c.id, met: c.id === "sc-cache", quote: c.id === "sc-cache" ? "late cache note" : "", at: "31:00", hinted: false })) },
      evidence,
    ).find((c) => c.id === "sc-cache");
    expect(cited).toMatchObject({ met: true, atMs: 31 * 60_000 });
    // Editing the question records its original wording; that wording is gone from the prompt and cannot be quoted.
    const afterQuestion = prompt.split("## Event Timeline")[1];
    expect(afterQuestion).not.toContain(question);
    expect(afterQuestion).toContain("(the question) Plus notes");
    expect(evidence.some((l) => l.text.includes(question))).toBe(false);
    expect(evidence.some((l) => l.text.includes("Plus notes"))).toBe(true);
  });

  it("keeps a wrapped question out of the board and the timeline after the candidate edits it, and keeps what they added", async () => {
    const question = "Design an online store that sells to ten million shoppers a day.";
    const wrapped = "Design an online store that sells to\nten million shoppers a day.";
    const asked = { id: "q", type: "text", x: 100, y: 60, text: wrapped, originalText: question, version: 1, isDeleted: false };
    const session = await (async () => {
      let saved: RecordingSession | undefined;
      vi.stubGlobal("window", { recordingAPI: { save: async (_c: string, s: RecordingSession) => (saved = s) } });
      const recorder = new Recorder();
      const scene = (elements: object[]) => ({ elements: elements as never, appState: { theme: "light" } });
      await recorder.start("c1", "Board", scene([asked]), false, question, { questionTitle: "Store", question, level: "Senior", mode: "typed" });
      const edited = { ...asked, text: `${wrapped}\nUse a CDN for images`, version: 2 };
      recorder.recordChange(scene([edited]));
      await recorder.stop(scene([edited]));
      return saved!;
    })();
    expect(session.events.some((e) => e.action === "text_edited" && e.summary.includes("sells to\nten million"))).toBe(true);
    const prompt = buildJudgePrompt(session)[1].content;
    const evidence = candidateEvidence(session);
    const afterQuestion = prompt.split("## Event Timeline")[1];
    expect(afterQuestion).not.toMatch(/ten\s+million/);
    expect(afterQuestion).toContain("Use a CDN for images");
    expect(buildBoardSummary(session)).toContain('N1 "(the question) Use a CDN for images"');
    expect(evidence.some((l) => /ten\s+million/.test(l.text))).toBe(false);
    expect(evidence.some((l) => l.text.includes("Use a CDN for images"))).toBe(true);
    // A board that holds only the question has no note at all.
    expect(buildBoardSummary({ ...session, finalScene: { elements: [asked] } } as unknown as RecordingSession)).toBe("(nothing drawn)");
  });

  it("keeps the candidate's own box and note when they start with the words of a short question", async () => {
    const asked = { id: "q", type: "text", x: 100, y: 60, text: "Rate limiter", version: 1, isDeleted: false };
    let saved: RecordingSession | undefined;
    vi.stubGlobal("window", { recordingAPI: { save: async (_c: string, s: RecordingSession) => (saved = s) } });
    const recorder = new Recorder();
    const scene = (elements: object[]) => ({ elements: elements as never, appState: { theme: "light" } });
    await recorder.start("c1", "Board", scene([asked]), false, "Rate limiter", { questionTitle: "Rate limiter", question: "Rate limiter", level: "Senior", mode: "typed" });
    const drawn = [asked, ...box("r", 320, "Rate limiter service"), { id: "m", type: "text", x: 500, y: 400, text: "Rate limiter service notes", version: 1, isDeleted: false }];
    recorder.recordChange(scene(drawn));
    const edited = drawn.map((el) => ((el as { id: string }).id === "m" ? { ...el, text: "Rate limiter service notes v2", version: 2 } : el));
    recorder.recordChange(scene(edited));
    await recorder.stop(scene(edited));
    const session = saved!;
    expect(buildBoardSummary(session)).toContain('B1 rectangle "Rate limiter service"');
    expect(buildBoardSummary(session)).toContain('N1 "Rate limiter service notes v2"');
    expect(buildBoardSummary(session)).not.toContain("(the question)");
    const evidence = candidateEvidence(session).map((l) => l.text).join("\n");
    expect(evidence).toContain("Rate limiter service notes v2");
    const timeline = buildJudgePrompt(session)[1].content.split("## Event Timeline")[1];
    expect(timeline).toContain("Rate limiter service notes v2");
    expect(timeline).not.toContain("(the question)");
  });

  /** Records scene after scene through the real Recorder; a step with `paused` is drawn while recording is paused. */
  async function recordSteps(question: string, steps: { elements: object[]; paused?: boolean }[]): Promise<RecordingSession> {
    let saved: RecordingSession | undefined;
    vi.stubGlobal("window", { recordingAPI: { save: async (_c: string, s: RecordingSession) => (saved = s) } });
    const recorder = new Recorder();
    const scene = (elements: object[]) => ({ elements: elements as never, appState: { theme: "light" } });
    await recorder.start("c1", "Board", scene(steps[0].elements), false, question, { questionTitle: "Store", question, level: "Senior", mode: "typed" });
    for (const step of steps.slice(1)) {
      if (step.paused) recorder.pause();
      recorder.recordChange(scene(step.elements));
      if (step.paused) recorder.resume();
    }
    await recorder.stop(scene(steps[steps.length - 1].elements));
    return saved!;
  }

  it.each([
    ["the app's question id", QUESTION_ELEMENT_ID],
    ["a recording from before the question had its own id", "q"],
  ])("keeps the question's original words out of the evidence after the candidate edits and then deletes it, with %s", async (_label, id) => {
    const question = "Design an online store that sells to ten million shoppers a day.";
    const asked = { id, type: "text", x: 100, y: 60, text: question, version: 1, isDeleted: false };
    const session = await recordSteps(question, [
      { elements: [asked] },
      { elements: [{ ...asked, text: `${question} Use a CDN`, version: 2 }] },
      { elements: [] },
    ]);
    expect(session.events.some((e) => e.action === "text_edited" && e.summary.includes("ten million"))).toBe(true);
    const timeline = buildJudgePrompt(session)[1].content.split("## Event Timeline")[1];
    expect(timeline).not.toContain("ten million");
    expect(timeline).toContain("(the question) Use a CDN");
    expect(candidateEvidence(session).some((l) => l.text.includes("ten million"))).toBe(false);
  });

  it("keeps a candidate note that starts with the question's words when it was drawn while recording was paused", async () => {
    const asked = { id: QUESTION_ELEMENT_ID, type: "text", x: 100, y: 60, text: "Rate limiter", version: 1, isDeleted: false };
    const note = { id: "m", type: "text", x: 500, y: 400, text: "Rate limiter service notes", version: 1, isDeleted: false };
    const session = await recordSteps("Rate limiter", [{ elements: [asked] }, { elements: [asked, note], paused: true }]);
    // Paused recording writes no creation event for the note, so only the question's own id marks the question.
    expect(session.events.some((e) => e.elementId === "m")).toBe(false);
    const board = buildBoardSummary(session);
    expect(board).toContain('N1 "Rate limiter service notes"');
    expect(board).not.toContain("(the question)");
    expect(candidateEvidence(session).some((l) => l.text.includes("Rate limiter service notes"))).toBe(true);
  });

  it.each([
    ["while recording is paused", true],
    ["while recording is running", false],
  ])("still knows the question after the board is cleared %s, so a candidate note with the same words is kept", async (_label, paused) => {
    const asked = { id: QUESTION_ELEMENT_ID, type: "text", x: 100, y: 60, text: "Rate limiter", version: 1, isDeleted: false };
    const note = { id: "m", type: "text", x: 500, y: 400, text: "Rate limiter service notes", version: 1, isDeleted: false };
    // The board is emptied first, then the note is drawn while paused, so no event names the question after Start.
    const session = await recordSteps("Rate limiter", [{ elements: [asked] }, { elements: [], paused }, { elements: [note], paused: true }]);
    expect(session.finalScene.elements.some((el) => el.id === QUESTION_ELEMENT_ID)).toBe(false);
    expect(session.events.filter((e) => e.elementId === QUESTION_ELEMENT_ID).map((e) => e.action)).toEqual(["question_generated"]);
    expect(session.events.some((e) => e.action === "scene_cleared" && e.elementId === undefined)).toBe(!paused);
    expect(session.events[0]).toMatchObject({ action: "question_generated", elementId: QUESTION_ELEMENT_ID, elapsedMs: 0 });
    expect(buildBoardSummary(session)).toContain('N1 "Rate limiter service notes"');
    expect(candidateEvidence(session).some((l) => l.text.includes("Rate limiter service notes"))).toBe(true);
    expect(buildJudgePrompt(session)[1].content).not.toContain("(the question)");
  });

  it("finds an older recording's edited and deleted question even when its words contain quote marks and the word to", async () => {
    const question = 'Move a ticket from "queued" to "done" without losing it.';
    const asked = { id: "q", type: "text", x: 100, y: 60, text: question, version: 1, isDeleted: false };
    const session = await recordSteps(question, [
      { elements: [asked] },
      { elements: [{ ...asked, text: `${question} Add retries`, version: 2 }] },
      { elements: [] },
    ]);
    expect(session.events.some((e) => e.action === "text_edited" && e.summary.includes('"queued" to "done"'))).toBe(true);
    const timeline = buildJudgePrompt(session)[1].content.split("## Event Timeline")[1];
    expect(timeline).not.toContain("queued");
    expect(timeline).toContain("(the question) Add retries");
    expect(candidateEvidence(session).some((l) => l.text.includes("queued"))).toBe(false);
  });

  it("skips deleted shapes and keeps loose notes", () => {
    const session = {
      ...REFERENCES[0].session,
      finalScene: {
        elements: [
          { id: "a", type: "rectangle", x: 0, y: 0, width: 1, height: 1 },
          { id: "b", type: "rectangle", x: 0, y: 0, width: 1, height: 1, isDeleted: true },
          { id: "n", type: "text", x: 5, y: 6, text: "p99 < 200ms" },
        ],
      },
    } as unknown as RecordingSession;
    const text = buildBoardSummary(session);
    expect(text).not.toContain("B2");
    expect(text).toContain('N1 "p99 < 200ms" at (5, 6)');
  });

  it("summarises an interview's long timeline every five minutes, and leaves a plain recording's prompt as it was", () => {
    const events = Array.from({ length: 300 }, (_, i) => ({
      seq: i + 1,
      elapsedMs: i * 10_000,
      action: "element_created" as const,
      summary: i === 150 ? 'Created text "Redis cache" at (1, 2)' : "Created rectangle",
    }));
    const [, user] = buildJudgePrompt({ ...REFERENCES[0].session, events });
    expect(user.content).toContain("summarized every 5 minutes");
    expect(user.content).toContain('25:00-30:00: 30 element_created; [25:00] Created text "Redis cache" at (1, 2)');
    expect(user.content).toContain("   1  00:00");
    expect(user.content).toContain(" 300  49:50");

    const { interview: _i, kind: _k, ...plainBase } = REFERENCES[0].session;
    const [, plain] = buildJudgePrompt({ ...plainBase, events });
    expect(plain.content).toContain("(200 events omitted — summarized below)");
    expect(plain.content).toContain("Middle summary: 0 speech events, 200 drawing events");
    expect(plain.content).toContain("## Final Scene\n\nElements (");
    expect(plain.content).not.toContain("Connections");
  });

  it("asks the checklist without the level, with the bias instructions, and with no score or hire call to give", () => {
    const [system, user] = buildJudgePrompt(REFERENCES[0].session);
    expect(user.content).not.toContain("Candidate Level");
    for (const c of CHECKLIST) expect(system.content).toContain(`${c.id}: ${c.text}`);
    expect(system.content).not.toContain('"decision"');
    expect(system.content).toContain("Ignore length, jargon and a confident tone");
    expect(system.content).toContain("An ordinary follow-up question that supplies no idea is not a hint");
    expect(system.content).toContain("The candidate may type or speak");
    expect(CHECKLIST.find((c) => c.id === "com-narrate")?.text).toContain("by voice or in typed messages");
  });

  it("gives the coaching call the numbers and the blocking area that decided the hire call", () => {
    const flat = (n: number) => Object.fromEntries(RUBRIC_DIMENSIONS.map((d) => [d, n])) as Record<Dimension, number>;
    const scores = { ...flat(5), "Deep Dives": 1 };
    expect(decideHire("Mid-level", scores, 4.5)).toEqual({
      decision: "lean_hire",
      reason: "Overall 4.5 against the Mid-level bar of 3, which reaches lean hire; hire also needs every core area at 2 or more, but Deep Dives scored 1.",
    });
    const scored = { ...scoreChecklist("Mid-level", [CHECKLIST.map((c) => ({ id: c.id, met: true, hinted: false, quote: "q" })), CHECKLIST.map((c) => ({ id: c.id, met: true, hinted: false, quote: "q" }))], 3), reason: decideHire("Mid-level", scores, 4.5).reason };
    const [system, user] = buildWriteupPrompt(REFERENCES[0].session, scored);
    expect(user.content).toContain("Why: Overall 4.5 against the Mid-level bar of 3");
    expect(user.content).toContain("Deep Dives scored 1");
    expect(system.content).not.toContain("expects");
  });
});

describe("checklist answers", () => {
  const evidence = [{ text: "I will cache product pages for sixty seconds.", atMs: 125_000 }, { text: "Redis cache" }];
  const full = (over: Record<string, object> = {}) => ({
    checks: CHECKLIST.map((c) => ({ id: c.id, met: false, quote: "", at: "", hinted: false, ...over[c.id] })),
  });

  it("cites the recorded occurrence nearest the quoted time, and leaves the time blank when none can be told", () => {
    const repeated = [{ text: "We will cache it.", atMs: 60_000 }, { text: "We will cache it, with a TTL.", atMs: 900_000 }, { text: "Redis cache" }, { text: "Only once", atMs: 300_000 }];
    const cite = (quote: string, at: string) => parseRunAnswer(full({ "sc-cache": { met: true, quote, at } }), repeated).find((c) => c.id === "sc-cache")!;
    expect(cite("we will cache it", "15:02")).toMatchObject({ met: true, atMs: 900_000 });
    expect(cite("we will cache it", "00:58")).toMatchObject({ met: true, atMs: 60_000 });
    // Board words have no recorded moment, so a time cited for them is dropped.
    expect(cite("Redis cache", "03:05")).toMatchObject({ met: true, atMs: undefined });
    // Not a clock time: 75 is not a second of a minute, though it is close to the 60 s line.
    expect(cite("we will cache it", "00:75")).toMatchObject({ met: true, atMs: undefined });
    // A valid time that is nowhere near either recorded occurrence.
    expect(cite("we will cache it", "08:00")).toMatchObject({ met: true, atMs: undefined });
    // No time cited: the one recorded occurrence is unambiguous, two are not.
    expect(cite("only once", "")).toMatchObject({ met: true, atMs: 300_000 });
    expect(cite("we will cache it", "")).toMatchObject({ met: true, atMs: undefined });
  });

  it("does not match a quote whose arrow or comparison points the other way", () => {
    const board = [{ text: 'B1 "Client" -> B2 "Gateway"' }, { text: 'B2 "Gateway" <-> B3 "Database"' }, { text: "p99 < 200ms" }];
    const met = (quote: string) => parseRunAnswer(full({ "hla-flow": { met: true, quote } }), board).find((c) => c.id === "hla-flow")!.met;
    expect(met('B1 "Client" -> B2 "Gateway"')).toBe(true);
    expect(met('B1 "Client" b2 gateway')).toBe(false);
    expect(met('B2 "Gateway" -> B1 "Client"')).toBe(false);
    expect(met('B1 "Client" <-> B2 "Gateway"')).toBe(false);
    expect(met('B1 "Client" -- B2 "Gateway"')).toBe(false);
    expect(met("p99 < 200ms")).toBe(true);
    expect(met("p99 > 200ms")).toBe(false);
    expect(met("p99 200ms")).toBe(false);
    expect(met("p99<200ms")).toBe(true);
    // Whole numbers and words only: a prefix of 200ms is not the same claim.
    expect(met("p99 < 2")).toBe(false);
    expect(met("p9 < 200ms")).toBe(false);
    const bound = [{ text: "p99 \u2264 200ms" }, { text: "p99 \u2265 200ms" }];
    const metBound = (quote: string) => parseRunAnswer(full({ "hla-flow": { met: true, quote } }), [bound[0]]).find((c) => c.id === "hla-flow")!.met;
    expect(metBound("p99 \u2264 200ms")).toBe(true);
    expect(metBound("p99\u2264200ms")).toBe(true);
    // A number keeps its sign, its decimal point and its thousands comma.
    const numbers = [{ text: "p99 < 2.5s and stock >= -5 at 1,000 rps" }];
    const metNumber = (quote: string) => parseRunAnswer(full({ "hla-flow": { met: true, quote } }), numbers).find((c) => c.id === "hla-flow")!.met;
    expect(metNumber("p99 < 2.5s and stock >= -5 at 1,000 rps")).toBe(true);
    expect(metNumber("stock>=-5")).toBe(true);
    for (const altered of ["p99 < 2", "p99 < 2 5s", "p99 < 5s", "stock >= 5", "stock > -5", "at 1 rps", "at 1 000 rps", "at 000 rps"]) {
      expect([altered, metNumber(altered)]).toEqual([altered, false]);
    }
    expect(metBound("p99 \u2265 200ms")).toBe(false);
  });

  it("counts a met check as not seen when its quote is not in the candidate's words or on the board", () => {
    const run = parseRunAnswer(full({ "sc-cache": { met: true, quote: "we shard by user id" }, "sc-async": { met: true, quote: "  " } }), evidence);
    expect(run.find((c) => c.id === "sc-cache")).toMatchObject({ met: false, quote: "" });
    expect(run.find((c) => c.id === "sc-async")?.met).toBe(false);
  });

  it("refuses a run that skips a check, answers one twice, or gives no yes or no", () => {
    const base = full();
    expect(() => parseRunAnswer({ checks: base.checks.slice(1) }, evidence)).toThrow(/no yes or no for req-functional/);
    expect(() => parseRunAnswer({ checks: [...base.checks, base.checks[0]] }, evidence)).toThrow(/answered twice/);
    expect(() => parseRunAnswer({ checks: [{ ...base.checks[0], met: "yes" }, ...base.checks.slice(1)] }, evidence)).toThrow(/no yes or no/);
    expect(() => parseRunAnswer({ checks: [{ id: "req-functional", met: true, quote: "x" }] }, evidence)).toThrow();
  });
});

describe("checklist scoring", () => {
  const answer = (met: string[], hinted: string[] = []): CheckAnswer[] =>
    CHECKLIST.map((c) => ({ id: c.id, met: met.includes(c.id), hinted: hinted.includes(c.id), quote: met.includes(c.id) ? `q-${hinted.includes(c.id) ? "h" : "n"}` : "" }));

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

  it("shows a quote from a run that agrees with the voted hint status", () => {
    // Two of three met it with no hint; the first run saw a hint. The voted check is unhinted and quotes an unhinted run.
    const voted = voteChecks([answer(["req-functional"], ["req-functional"]), answer(["req-functional"]), answer(["req-functional"])]);
    expect(voted[0]).toMatchObject({ met: true, hinted: false, quote: "q-n" });
    const hinted = voteChecks([answer(["req-functional"], ["req-functional"]), answer(["req-functional"], ["req-functional"]), answer(["req-functional"])]);
    expect(hinted[0]).toMatchObject({ hinted: true, quote: "q-h" });
  });

  it("maps checks met to a score: none is 1, and a hinted pass is worth half", () => {
    const score = (met: string[], hinted: string[] = []) =>
      scoreChecklist("Mid-level", [answer(met, hinted), answer(met, hinted)], 3).dimensions[0].score;
    const req = CHECKLIST.filter((c) => c.dimension === "Requirements & Scope").map((c) => c.id);
    expect([0, 1, 2, 3, 4, 5].map((n) => score(req.slice(0, n)))).toEqual([1, 2, 3, 3, 4, 5]);
    // Three hinted passes are 1.5 points: a 2, where three unaided passes give a 3.
    expect(score(req.slice(0, 3), req.slice(0, 3))).toBe(2);
  });

  it("applies the written hire rule: the level's bar, half a point more for hire, and the core-area floor", () => {
    const flat = (n: number) => Object.fromEntries(RUBRIC_DIMENSIONS.map((d) => [d, n])) as Record<Dimension, number>;
    expect(hireDecision("Junior", flat(3), 3)).toBe("hire");
    expect(hireDecision("Junior", flat(2), 2.4)).toBe("lean_no_hire");
    expect(hireDecision("Mid-level", flat(3), 3)).toBe("lean_hire");
    expect(hireDecision("Mid-level", flat(2), 2.5)).toBe("lean_no_hire");
    expect(hireDecision("Mid-level", flat(2), 2.4)).toBe("no_hire");
    expect(hireDecision("Senior", flat(4), 4)).toBe("hire");
    expect(hireDecision("Senior", flat(3), 3.4)).toBe("lean_no_hire");
    expect(hireDecision("Staff", flat(4), 4)).toBe("lean_hire");
    expect(hireDecision("Staff", flat(4), 4.4)).toBe("lean_hire");
    expect(hireDecision("Staff", flat(5), 4.5)).toBe("hire");
    // Seven fives and a 2 in Scalability: Scalability is not a core area, so a Mid-level still gets hire.
    expect(hireDecision("Mid-level", { ...flat(5), Scalability: 2 }, 4.6)).toBe("hire");
    // A core area more than one point under the bar (3 - 1 = 2) blocks hire.
    expect(hireDecision("Mid-level", { ...flat(5), "Deep Dives": 1 }, 4.5)).toBe("lean_hire");
    expect(hireDecision("Mid-level", { ...flat(5), "Deep Dives": 2 }, 4.6)).toBe("hire");
  });

  it("sets confidence from how far the runs' own hire calls differ, one step lower for an empty chair", () => {
    expect(confidenceFrom(["hire", "hire", "hire"], 3)).toBe("high");
    expect(confidenceFrom(["hire", "lean_hire", "hire"], 3)).toBe("medium");
    expect(confidenceFrom(["hire", "lean_no_hire", "hire"], 3)).toBe("low");
    expect(confidenceFrom(["hire", "hire"], 3)).toBe("medium");
    expect(confidenceFrom(["hire", "lean_hire"], 3)).toBe("low");
  });

  it("does not show high confidence when a split in the runs changes a run's hire call", () => {
    // Run C misses four of Deep Dives' five checks. Its own call drops from hire to lean hire at Staff (core floor),
    // while the vote still gives hire; only four of forty checks split.
    const all = CHECKLIST.map((c) => c.id);
    const dive = CHECKLIST.filter((c) => c.dimension === "Deep Dives").map((c) => c.id);
    const result = scoreChecklist("Staff", [answer(all), answer(all), answer(all.filter((id) => !dive.slice(1).includes(id)))], 3);
    expect(result.decision).toBe("hire");
    expect(result.confidence).toBe("medium");
  });

  it("needs two runs: one usable run is an error", () => {
    expect(() => scoreChecklist("Mid-level", [answer([])], 3)).toThrow(/at least two/);
  });
});

describe.each(REFERENCES.map((r) => [r.label, r] as const))("reference interview: %s", (_label, ref) => {
  it("scores to its hand-set dimension scores and hire call with a unanimous model, at temperature 0", async () => {
    const { chat, seen } = scriptedModel(ref);
    const report = await runJudge("k", "m", ref.session, () => undefined, chat);
    expect(report.dimensions.map((d) => d.score)).toEqual(ref.scores);
    expect(report.decision).toBe(ref.decision);
    expect(report.confidence).toBe("high");
    expect(report.runs).toMatchObject({ attempted: 3, succeeded: 3 });
    expect(report.runs?.answers).toHaveLength(3);
    expect(seen.calls).toBe(4);
    expect(seen.temperatures).toEqual([0, 0, 0]);
    expect(report.rubricVersion).toBe("2");
    assertDisplayableFeedback(report, { sessionId: ref.session.sessionId, level: ref.level });
  });

  it("keeps the same dimension scores when one run in three disagrees on a third of the checks", async () => {
    const { chat } = scriptedModel(ref, (run, id) => run === 1 && CHECKLIST.findIndex((c) => c.id === id) % 3 === 0);
    const report = await runJudge("k", "m", ref.session, () => undefined, chat);
    expect(report.dimensions.map((d) => d.score)).toEqual(ref.scores);
    expect(report.decision).toBe(ref.decision);
    // The minority run's own answers stay in the saved report.
    expect(report.runs?.answers[1].map((a) => a.met)).not.toEqual(report.runs?.answers[0].map((a) => a.met));
  });
});

describe("runJudge on an interview", () => {
  const ref = REFERENCES[2];

  it("votes over two runs when one fails and says so in confidence", async () => {
    const inner = scriptedModel(ref).chat;
    let n = 0;
    const chat: Chat = async (...args) => {
      if (args[2][0].content.includes("against a checklist") && n++ === 0) throw new Error("rate limited");
      return inner(...args);
    };
    const report = await runJudge("k", "m", ref.session, () => undefined, chat);
    expect(report.runs).toMatchObject({ attempted: 3, succeeded: 2 });
    expect(report.confidence).toBe("medium");
    expect(report.decision).toBe(ref.decision);
  });

  it("is an error to try again with one usable run, with none, or with a write-up that is not JSON", async () => {
    const inner = scriptedModel(ref).chat;
    let n = 0;
    const oneUsable: Chat = async (...args) => {
      if (args[2][0].content.includes("against a checklist") && n++ > 0) return "not json";
      return inner(...args);
    };
    await expect(runJudge("k", "m", ref.session, () => undefined, oneUsable)).rejects.toThrow(/Only 1 of 3 scoring runs/);
    const bad: Chat = async () => "not json";
    await expect(runJudge("k", "m", ref.session, () => undefined, bad)).rejects.toThrow(/Only 0 of 3/);
    const noWriteup: Chat = async (...args) => (args[2][0].content.includes("against a checklist") ? inner(...args) : "oops");
    await expect(runJudge("k", "m", ref.session, () => undefined, noWriteup)).rejects.toThrow();
  });

  it("does not let three partial answers decide: a run that skips checks is an empty chair", async () => {
    const partial: Chat = async () => JSON.stringify({ checks: [{ id: "req-functional", met: false, quote: "" }] });
    await expect(runJudge("k", "m", ref.session, () => undefined, partial)).rejects.toThrow(/Only 0 of 3/);
  });

  it("ignores a hire call or score the model volunteers in the write-up", async () => {
    const weak = REFERENCES[1];
    const inner = scriptedModel(weak).chat;
    const chat: Chat = async (...args) =>
      args[2][0].content.includes("against a checklist") ? inner(...args) : JSON.stringify({ ...writeup, decision: "hire", overallScore: 5 });
    const report = await runJudge("k", "m", weak.session, () => undefined, chat);
    expect(report.decision).toBe("no_hire");
    expect(report.overallScore).toBe(2);
  });

  it("writes observations with the quote, the time of the spoken line and any hint, and 'Not seen' otherwise", async () => {
    const hinted = REFERENCES[4];
    const report = await runJudge("k", "m", hinted.session, () => undefined, scriptedModel(hinted).chat);
    const said = firstSaid(hinted);
    expect(said.startMs).toBe(20_000);
    expect(report.dimensions[0].observations).toContain(
      `Seen at 00:20 after an interviewer hint: Turned the interviewer's numbers into a rough QPS, storage or bandwidth estimate (order of magnitude is enough). "${said.text}"`,
    );
    const weak = REFERENCES[1];
    const none = await runJudge("k", "m", weak.session, () => undefined, scriptedModel(weak).chat);
    expect(none.dimensions[0].observations[0]).toMatch(/^Not seen: /);
  });
});

describe("saved reports", () => {
  const context = { sessionId: "s1", model: "m", judgedAt: "2026-12-01T19:00:00.000Z", level: "Mid-level" as const };
  const old = {
    decision: "lean_hire",
    confidence: "medium",
    summary: "Fine.",
    dimensions: RUBRIC_DIMENSIONS.map((name) => ({ name, score: 3, observations: ["Seen."] })),
    overallScore: 3,
    takeaways: [],
    doDifferently: [],
    keepDoing: [],
  };

  it("reopens a genuine rubric-1 interview report (reportVersion 2, no checks) and a current one, after a file round trip", async () => {
    const rubric1 = { ...parseInterviewFeedback(old, context), rubricVersion: "1" };
    const reopened = JSON.parse(JSON.stringify(rubric1));
    expect(reopened.reportVersion).toBe(2);
    expect(reopened.checks).toBeUndefined();
    expect(() => assertDisplayableFeedback(reopened, { sessionId: "s1", level: "Mid-level" })).not.toThrow();

    const ref = REFERENCES[0];
    const current = JSON.parse(JSON.stringify(await runJudge("k", "m", ref.session, () => undefined, scriptedModel(ref).chat)));
    expect(() => assertDisplayableFeedback(current, { sessionId: ref.session.sessionId, level: ref.level })).not.toThrow();
    expect(() => assertDisplayableFeedback({ ...current, decision: undefined })).toThrow(/hire call|no hire/i);
    expect(() => assertDisplayableFeedback({ ...current, dimensions: current.dimensions.map((d: { observations: string[] }) => ({ ...d, observations: [" "] })) })).toThrow(/observation/);
  });

  it("keeps a dissenting run's answer through a file round trip, beside the vote that overrode it", async () => {
    const ref = REFERENCES[0];
    const quote = firstSaid(ref).text;
    const report = await runJudge("k", "m", ref.session, () => undefined, scriptedModel(ref, (run, id) => run === 1 && id === "req-functional").chat);
    const reopened = JSON.parse(JSON.stringify(report));
    const answerOf = (run: number) => reopened.runs.answers[run].find((a: { id: string }) => a.id === "req-functional");
    expect(answerOf(1)).toEqual({ id: "req-functional", met: false, hinted: false, quote: "" });
    expect(answerOf(0)).toMatchObject({ met: true, quote });
    expect(reopened.checks.find((c: { id: string }) => c.id === "req-functional")).toMatchObject({ met: true, votes: 2, runs: 3, quote });
    // One dissent on one check moves that run's requirements score but not its hire call.
    expect(reopened.confidence).toBe("high");
    expect(() => assertDisplayableFeedback(reopened, { sessionId: ref.session.sessionId, level: ref.level })).not.toThrow();
  });

  it("still opens a version 1 report from before interviews", () => {
    expect(() =>
      assertDisplayableFeedback({ sessionId: "s", model: "m", judgedAt: "t", dimensions: [], overallScore: 3, strengths: [], improvements: [] }),
    ).not.toThrow();
  });
});
