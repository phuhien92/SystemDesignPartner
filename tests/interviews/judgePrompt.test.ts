import { describe, expect, it } from "vitest";
import type { RecordingSession } from "../../src/entities/recording/model/types";
import { buildJudgePrompt } from "../../src/features/judge/api/buildJudgePrompt";
import { RUBRIC_DIMENSIONS } from "../../src/features/interviews/model/feedback";

// Intent source: approved SYST-34 piece 2 - the feedback prompt names the level chosen at start and gets the
// full transcript as its own section; the rubric text and old (plain recording) prompts stay as they were.

const base: RecordingSession = {
  schemaVersion: "1.4",
  app: "system-design-ai",
  sessionId: "s1",
  canvasId: "c1",
  canvasName: "Design an E-commerce Service",
  startedAt: "2026-12-01T18:00:00.000Z",
  endedAt: "2026-12-01T18:40:00.000Z",
  durationMs: 40 * 60_000,
  eventCount: 0,
  events: [],
  finalScene: { elements: [] },
  question: "Design an online store.",
};

describe("judge prompt", () => {
  it("asks an interview for a hire call at its level and includes the whole transcript", () => {
    const turns = Array.from({ length: 300 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      text: `turn ${i}`,
      startMs: i * 5000,
      endMs: i * 5000,
      source: "speak" as const,
    }));
    const [system, user] = buildJudgePrompt({
      ...base,
      kind: "interview",
      interview: { questionTitle: "E-commerce", question: "Design an online store.", level: "Senior", mode: "speak" },
      transcript: turns,
    });
    expect(system.content).toContain("hire call for Senior");
    expect(system.content).toContain('"decision": "no_hire" | "lean_no_hire" | "lean_hire" | "hire"');
    expect(user.content).toContain("## Candidate Level\n\nSenior");
    expect(user.content).toContain("[0:00] Candidate: turn 0");
    expect(user.content).toContain("[24:55] Interviewer: turn 299");
    expect(user.content.match(/Candidate: turn|Interviewer: turn/g)).toHaveLength(300);
  });

  it("gives an interview one answer format and says each thing once", () => {
    const [system, user] = buildJudgePrompt({
      ...base,
      kind: "interview",
      interview: { questionTitle: "E-commerce", question: "Design an online store.", level: "Senior", mode: "typed" },
      transcript: [{ role: "user", text: "Who are the users?", startMs: 5000, endMs: 5000, source: "text" }],
      events: [
        { seq: 1, elapsedMs: 5000, action: "candidate_question", summary: "[text] Who are the users?" },
        { seq: 2, elapsedMs: 9000, action: "element_created", summary: "Created rectangle" },
      ],
    });
    expect(system.content).not.toContain('"strengths"');
    expect(system.content).not.toContain('"improvements"');
    expect(system.content).not.toContain("Write each improvement as one string");
    expect(user.content.match(/Who are the users\?/g)).toHaveLength(1);
    expect(user.content).toContain("Created rectangle");
  });

  it("spells every dimension name the parser requires in the interview answer format", () => {
    const [system] = buildJudgePrompt({
      ...base,
      kind: "interview",
      interview: { questionTitle: "E-commerce", question: "Design an online store.", level: "Senior", mode: "typed" },
      transcript: [],
    });
    const schema = system.content.slice(system.content.indexOf("Respond in valid JSON"));
    for (const name of RUBRIC_DIMENSIONS) expect(schema).toContain(`"${name}"`);
  });

  it("gives the Judge dictated speech once and keeps narration only the audio has", () => {
    const [, user] = buildJudgePrompt({
      ...base,
      kind: "interview",
      interview: { questionTitle: "E-commerce", question: "Design an online store.", level: "Senior", mode: "typed" },
      transcript: [{ role: "user", text: "What scale are we at?", startMs: 125_000, endMs: 125_000, source: "voice", spokenFromMs: 118_000 }],
      transcription: [
        { startMs: 60_000, endMs: 70_000, text: "I will start with the buyer flow." },
        { startMs: 119_000, endMs: 124_000, text: "What scale are we at?" },
      ],
    });
    expect(user.content.match(/What scale are we at\?/g)).toHaveLength(1);
    expect(user.content).toContain("I will start with the buyer flow.");
  });

  it("leaves the prompt for a plain recording as it was: old schema, no level, no transcript section", () => {
    const [system, user] = buildJudgePrompt(base);
    expect(system.content).toContain('"improvements": [string, string, ...]');
    expect(system.content).not.toContain("hire call");
    expect(user.content).not.toContain("## Candidate Level");
    expect(user.content).not.toContain("## Transcript");
  });
});
