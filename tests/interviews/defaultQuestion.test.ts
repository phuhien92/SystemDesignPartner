import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { InterviewSummary } from "../../src/entities/interview/model/types";
import type { RecordingSession } from "../../src/entities/recording/model/types";
import { openQuestionBox, sampleForNewUser } from "../../src/features/interviews/model/defaultQuestion";
import { titleFromQuestion } from "../../src/features/interviews/ui/StartPracticeDialog";
import { DEFAULT_QUESTION } from "../../src/features/questions";

// Intent source: the request for a default practice question so someone trying the app can start at once -
// Start a practice offers the online store sample question titled "Online store" when the saved-practice list
// loaded empty, and leaves returning users and typed or generated text untouched.

const referencePractice = JSON.parse(
  readFileSync(new URL("./reference/practice-1.json", import.meta.url), "utf8"),
) as RecordingSession;

const savedPractice: InterviewSummary = {
  sessionId: referencePractice.sessionId,
  canvasId: referencePractice.canvasId,
  questionTitle: referencePractice.interview!.questionTitle,
  startedAt: referencePractice.startedAt,
  durationMs: referencePractice.durationMs,
  level: referencePractice.interview!.level,
  mode: referencePractice.interview!.mode,
};

describe("default practice question", () => {
  it("uses the online store prompt that the reference interviews score against", () => {
    expect(DEFAULT_QUESTION).toEqual({
      title: referencePractice.interview!.questionTitle,
      full: referencePractice.interview!.question,
    });
  });

  it("offers the sample only after the saved-practice list loads empty", () => {
    expect(sampleForNewUser({ status: "loading" }, [], DEFAULT_QUESTION)).toBeUndefined();
    expect(sampleForNewUser({ status: "error", error: "Permission denied" }, [], DEFAULT_QUESTION)).toBeUndefined();
    expect(sampleForNewUser({ status: "ready", unreadable: 0 }, [], DEFAULT_QUESTION)).toEqual({
      title: "Online store",
      full: "Design an online store that sells to ten million shoppers a day.",
    });
    expect(sampleForNewUser({ status: "ready", unreadable: 0 }, [savedPractice], DEFAULT_QUESTION)).toBeUndefined();
  });

  it("prefills an empty box for a new person, preserves typed or generated text, and clears an untouched sample once returning", () => {
    const empty = { question: "", generatedTitle: undefined, showingSample: false };
    const prefilled = openQuestionBox(empty, DEFAULT_QUESTION);
    expect(prefilled).toEqual({
      question: "Design an online store that sells to ten million shoppers a day.",
      generatedTitle: "Online store",
      showingSample: true,
    });

    // Once the first practice is saved, reopening without having typed anything opens empty instead of keeping the sample.
    expect(openQuestionBox(prefilled, undefined)).toEqual(empty);

    // Returning person opening from empty stays empty.
    expect(openQuestionBox(empty, undefined)).toEqual(empty);

    // Text a person typed or generated is never replaced on reopen, whether new or returning.
    const typed = { question: "Design a distributed rate limiter for public APIs.", generatedTitle: undefined, showingSample: false };
    expect(openQuestionBox(typed, DEFAULT_QUESTION)).toEqual(typed);
    expect(openQuestionBox(typed, undefined)).toEqual(typed);
    expect(titleFromQuestion(typed.question)).toBe("Design a distributed rate limiter for public APIs");
  });
});
