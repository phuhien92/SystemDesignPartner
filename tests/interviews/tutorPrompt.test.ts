import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RecordingSession } from "../../src/entities/recording/model/types";
import { parseInterviewFeedback } from "../../src/features/interviews/model/feedback";
import { buildTutorMessages } from "../../src/features/tutor";

// Intent source: the personal tutor task - a tutor beside an interview's feedback and replay answers questions about
// them, so it must be given that feedback and that interview, and know where the replay stood when asked from it.

// A short interview recorded in the app: three turns, a question written on the board and two boxes drawn.
const session = JSON.parse(readFileSync(new URL("./fixtures/recorded-practice.json", import.meta.url), "utf8")) as RecordingSession;

const report = parseInterviewFeedback(
  {
    decision: "no_hire",
    confidence: "high",
    summary: "The session ended at the scale question, before any requirement or component was named.",
    dimensions: [
      "Requirements & Scope",
      "Problem Navigation",
      "High-Level Architecture",
      "Tradeoffs & Reasoning",
      "Deep Dives",
      "Scalability",
      "Data & API Design",
      "Communication",
    ].map((name) => ({ name, score: 1, observations: ["Nothing was said or drawn for this before the session ended."] })),
    overallScore: 1,
    takeaways: [
      {
        title: "Answer the scale question with numbers",
        detail: "The interviewer asked what scale to assume and the session ended there.",
        moments: [{ at: "0:04", label: "Scale question" }],
      },
    ],
    doDifferently: [
      {
        title: "Name each box as you draw it",
        whatHappened: "Two rectangles were drawn with no labels.",
        example: "Label the first box Web servers and say what it serves.",
        drill: "Draw three labelled boxes in two minutes.",
        moments: [{ at: "0:14", label: "Second box" }],
      },
    ],
    keepDoing: [{ title: "Started from the buyer flow", detail: "You chose the flow that carries the load.", moments: [] }],
  },
  { sessionId: session.sessionId, model: "judge-model", judgedAt: "2026-12-02T23:41:00.000Z", level: "Mid-level" },
);

describe("tutor prompt", () => {
  it("gives the tutor the feedback and the interview it explains, with the question last", () => {
    const messages = buildTutorMessages(session, report, [{ role: "user", text: "Why is this a no hire?" }]);
    const system = messages[0];
    expect(system.role).toBe("system");
    expect(system.content).toContain("Hire call: No hire for Mid-level (high confidence)");
    expect(system.content).toContain("Moments: 0:04 Scale question");
    expect(system.content).toContain("What to say or draw: Label the first box Web servers and say what it serves.");
    expect(system.content).toContain("[0:04] Candidate: Round 1: I will start with the buyer flow.");
    expect(system.content).toContain("## Interview Question\n\nDesign an online store that sells to ten million shoppers a day.");
    // The tutor reads the same record as coaching, level included, and the board as a list of the two boxes drawn.
    expect(system.content).toContain("## Candidate Level\n\nMid-level");
    const board = system.content.split("## Final Board")[1] ?? "";
    expect(board).toContain("B1 rectangle (no label) at (294, 286)");
    expect(board).toContain("B2 rectangle (no label) at (294, 426)");
    expect(messages.slice(1)).toEqual([{ role: "user", content: "Why is this a no hire?" }]);
  });

  it("says where the replay stood for a question asked from it and keeps the conversation in order", () => {
    const messages = buildTutorMessages(session, report, [
      { role: "user", text: "Why is this a no hire?" },
      { role: "assistant", text: "At 0:04 you were asked for a scale and the session ended there." },
      { role: "user", text: "What was I drawing here?", atMs: 14_763 },
    ]);
    expect(messages.slice(1)).toEqual([
      { role: "user", content: "Why is this a no hire?" },
      { role: "assistant", content: "At 0:04 you were asked for a scale and the session ended there." },
      { role: "user", content: "(Asked while watching the replay at 0:14.)\nWhat was I drawing here?" },
    ]);
  });
});
