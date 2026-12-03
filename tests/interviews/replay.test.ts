import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RecordingSession } from "../../src/entities/recording/model/types";
import { boardAt, clampReplayMs, replayDurationMs, transcriptAt } from "../../src/features/interviews/model/replay";

// Intent source: approved SYST-34 piece 3 - a replay shows a saved interview's board and transcript over time
// on one clock with pauses removed. The fixture is a practice the app recorded (question on the board from the
// start, a rectangle drawn at 1.8 s, another at 14.8 s).

const recorded = JSON.parse(
  readFileSync(new URL("./fixtures/recorded-practice.json", import.meta.url), "utf8"),
) as RecordingSession;

const ids = (session: RecordingSession, ms: number) => boardAt(session, ms).map((e) => e.id);
const [question, first, second] = recorded.finalScene.elements.map((e) => e.id);

describe("board over time", () => {
  it("shows only the question before anything is drawn", () => {
    expect(ids(recorded, 0)).toEqual([question]);
  });

  it("adds each shape when it was drawn, not before", () => {
    expect(ids(recorded, 1843)).toEqual([question]);
    expect(ids(recorded, 2000)).toEqual([question, first]);
    expect(ids(recorded, 14762)).toEqual([question, first]);
    expect(ids(recorded, 14763)).toEqual([question, first, second]);
  });

  it("takes a shape off the board after it was deleted and on again when it comes back", () => {
    const withDelete: RecordingSession = {
      ...recorded,
      events: [
        ...recorded.events,
        { seq: 4, action: "element_deleted", summary: "Deleted rectangle", elementId: first, elementType: "rectangle", elapsedMs: 16000 },
        { seq: 5, action: "element_created", summary: "Created rectangle", elementId: first, elementType: "rectangle", elapsedMs: 16500 },
      ],
    };
    expect(ids(withDelete, 15000)).toContain(first);
    expect(ids(withDelete, 16200)).not.toContain(first);
    expect(ids(withDelete, 16600)).toContain(first);
  });

  it("empties the board when the scene was cleared, question included", () => {
    const cleared: RecordingSession = {
      ...recorded,
      events: [...recorded.events, { seq: 4, action: "scene_cleared", summary: "Cleared the scene", elapsedMs: 16000 }],
    };
    expect(ids(cleared, 15999)).toHaveLength(3);
    expect(ids(cleared, 16000)).toEqual([]);
  });

  it("shows a moved shape where it stood at that moment", () => {
    const moved: RecordingSession = {
      ...recorded,
      events: [
        ...recorded.events,
        { seq: 4, action: "element_moved", summary: "Moved rectangle", elementId: first, elementType: "rectangle", elapsedMs: 10000, snapshot: { type: "rectangle", x: 500, y: 300 } },
      ],
    };
    const x = (ms: number) => boardAt(moved, ms).find((e) => e.id === first)?.x;
    expect(x(9000)).toBe(294);
    expect(x(10000)).toBe(500);
  });
});

describe("transcript over time", () => {
  const session: RecordingSession = {
    ...recorded,
    transcript: [
      { role: "assistant", text: "What scale are we at?", startMs: 0, endMs: 0, source: "text" },
      { role: "user", text: "Ten million a day.", startMs: 90_000, endMs: 90_000, source: "text" },
      { role: "assistant", text: "Go on.", startMs: 120_000, endMs: 125_000, source: "speak" },
    ],
  };

  it("says only the turns that have started, and marks the newest", () => {
    expect(transcriptAt(session, 89_999)).toMatchObject({ currentIndex: 0 });
    expect(transcriptAt(session, 89_999).turns).toHaveLength(1);
    expect(transcriptAt(session, 120_000)).toMatchObject({ currentIndex: 2 });
  });

  it("runs on the saved duration, which leaves paused time out, and clamps a feedback moment into it", () => {
    expect(replayDurationMs(recorded)).toBe(16881);
    expect(clampReplayMs(recorded, 999_999)).toBe(16881);
    expect(clampReplayMs(recorded, -5)).toBe(0);
  });
});
