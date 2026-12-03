import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { joinWebm, webmDurationMs } from "../../src/shared/lib/audio/joinWebm";
import { afterEach, beforeEach, vi } from "vitest";
import { Recorder } from "../../src/features/recorder/model/Recorder";

// Intent source: the review of the draft change: a resumed interview's audio must play past the join, not stop where
// the second recording starts. The fixtures are two real Chromium MediaRecorder recordings (Opus in WebM, about 1.9 s each).
const piece = (n: number) => new Uint8Array(readFileSync(new URL(`./fixtures/audio/chromium-piece-${n}.webm`, import.meta.url)));
const ONE = piece(1);
const TWO = piece(2);

beforeEach(() => {
  vi.stubGlobal("window", { recordingAPI: { save: async () => undefined } });
});
afterEach(() => vi.unstubAllGlobals());

describe("joining recordings", () => {
  it("makes one stream as long as the recordings together", () => {
    expect(webmDurationMs(ONE)).toBe(1940);
    const joined = joinWebm(ONE, TWO)!;
    expect(webmDurationMs(joined)).toBe(3880);
    // Every later cluster starts where the earlier ones ended, so a player sees steadily rising time.
    expect(joined.length).toBeGreaterThan(ONE.length + TWO.length - 400);
  });

  it("joins recordings that were already written back to back, as a draft's audio file is", () => {
    const back = new Uint8Array(ONE.length + TWO.length);
    back.set(ONE);
    back.set(TWO, ONE.length);
    const three = joinWebm(back, ONE)!;
    expect(webmDurationMs(three)).toBe(5820);
    expect(webmDurationMs(joinWebm(joinWebm(ONE, TWO)!, ONE)!)).toBe(5820);
  });

  it("drops a tail that a crash cut short and keeps the whole clusters before it", () => {
    const cut = ONE.subarray(0, ONE.length - 300);
    const joined = joinWebm(cut, TWO)!;
    expect(webmDurationMs(joined)).toBeGreaterThan(webmDurationMs(TWO)!);
    expect(webmDurationMs(joined)).toBeLessThan(3880);
  });

  it("returns one recording as it is and refuses what is not a WebM", () => {
    expect(joinWebm(ONE)).toEqual(ONE);
    expect(joinWebm(new TextEncoder().encode("not audio at all"), ONE)).toBeUndefined();
  });

  it("is what the recorder saves when an interview that had audio is resumed and recorded again", async () => {
    const recorder = new Recorder();
    const meta = { questionTitle: "t", question: "q", level: "Senior" as const, mode: "typed" as const };
    const draft = {
      draftVersion: 1, savedAt: "2026-12-02T18:00:00.000Z", sessionId: "s-1", canvasId: "c-1", canvasName: "t", interview: meta,
      startedAt: "2026-12-02T18:00:00.000Z", elapsedMs: 1_940, events: [], audioGaps: [], audio: { mimeType: "audio/webm", savedMs: 1_940 },
      resumes: [], messages: [], captions: [],
    };
    await recorder.restoreInterview(draft, { elements: [], appState: { theme: "light", viewBackgroundColor: "#ffffff" } }, new Blob([ONE], { type: "audio/webm" }), false);
    (recorder as unknown as { stoppedAudio: unknown }).stoppedAudio = { blob: new Blob([TWO], { type: "audio/webm" }), chunks: [] };
    const session = await recorder.stop({ elements: [], appState: { theme: "light", viewBackgroundColor: "#ffffff" } }, { transcript: [] });
    expect(webmDurationMs(new Uint8Array(await session!.audioBlob!.arrayBuffer()))).toBe(3880);
  });

  it("joins earlier audio that already holds two recordings when nothing new follows", async () => {
    const recorder = new Recorder();
    const meta = { questionTitle: "t", question: "q", level: "Senior" as const, mode: "typed" as const };
    const draft = {
      draftVersion: 1, savedAt: "2026-12-02T18:00:00.000Z", sessionId: "s-2", canvasId: "c-1", canvasName: "t", interview: meta,
      startedAt: "2026-12-02T18:00:00.000Z", elapsedMs: 3_880, events: [], audioGaps: [], audio: { mimeType: "audio/webm", savedMs: 3_880 },
      resumes: [], messages: [], captions: [],
    };
    const scene = { elements: [], appState: { theme: "light", viewBackgroundColor: "#ffffff" } };
    await recorder.restoreInterview(draft, scene, new Blob([ONE, TWO], { type: "audio/webm" }), false);
    const session = await recorder.stop(scene, { transcript: [] });
    expect(webmDurationMs(new Uint8Array(await session!.audioBlob!.arrayBuffer()))).toBe(3880);
  });
});
