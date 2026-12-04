import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Recorder } from "../../src/features/recorder/model/Recorder";
import type { RecordingSession } from "../../src/entities/recording/model/types";

// Intent source: approved SYST-34 piece 3 - the replay shows the board at any moment, so an interview must keep
// a snapshot for every board event (a plain recording keeps one in ten, as before).

const rect = (i: number) => ({ id: `r${i}`, type: "rectangle", x: i * 10, y: 0, width: 50, height: 40, version: 1, isDeleted: false });

async function record(interview: boolean): Promise<RecordingSession> {
  let saved: RecordingSession | undefined;
  vi.stubGlobal("window", { recordingAPI: { save: async (_c: string, s: RecordingSession) => (saved = s) } });
  const recorder = new Recorder();
  const elements: ReturnType<typeof rect>[] = [];
  const scene = () => ({ elements: [...elements], appState: { theme: "light" } });
  await recorder.start("c1", "Board", scene(), false, "Design a store.", interview ? { questionTitle: "Store", question: "Design a store.", level: "Senior", mode: "typed" } : undefined);
  for (let i = 0; i < 12; i++) {
    elements.push(rect(i));
    recorder.recordChange(scene());
  }
  await recorder.stop(scene());
  return saved!;
}

describe("snapshots kept for the replay", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps one on every board event of an interview", async () => {
    const session = await record(true);
    expect(session.events).toHaveLength(12);
    expect(session.events.every((e) => e.snapshot)).toBe(true);
  });

  it("keeps one in ten on a plain recording", async () => {
    const session = await record(false);
    expect(session.events.filter((e) => e.snapshot).map((e) => e.seq)).toEqual([1, 10]);
  });
});

describe("a shape that grows in place while it is drawn", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // Excalidraw grows the element it created by mutating that same object during the drag and bumping its version.
  it("records the drawn size, not the 0 by 0 first look", async () => {
    let saved: RecordingSession | undefined;
    vi.stubGlobal("window", { recordingAPI: { save: async (_c: string, s: RecordingSession) => (saved = s) } });
    const recorder = new Recorder();
    const box = { id: "box", type: "rectangle", x: 10, y: 10, width: 0, height: 0, version: 1, isDeleted: false };
    const scene = () => ({ elements: [box], appState: { theme: "light" } });
    await recorder.start("c1", "Board", { elements: [], appState: { theme: "light" } }, false, "Design a store.", { questionTitle: "Store", question: "Design a store.", level: "Senior", mode: "typed" });
    recorder.recordChange(scene());
    for (let step = 1; step <= 5; step++) {
      vi.setSystemTime(Date.now() + 20);
      Object.assign(box, { width: step * 28, height: step * 16, version: box.version + 1 });
      recorder.recordChange(scene());
    }
    await recorder.stop({ elements: [{ ...box }], appState: { theme: "light" } });

    const last = saved!.events.filter((e) => e.elementId === "box").at(-1)!;
    expect(last.snapshot).toMatchObject({ width: 140, height: 80 });
  });
});
