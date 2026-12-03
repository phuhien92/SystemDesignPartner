import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendDraftAudio, discardDraft, listDrafts, loadDraft, saveDraft } from "../../electron/interviewDrafts";
import { listInterviewSummaries } from "../../electron/interviewIndex";
import { parseInterviewDraft, resumeAudioGap, type InterviewDraft } from "../../src/features/interviews/model/draft";
import { Recorder } from "../../src/features/recorder/model/Recorder";
import type { InterviewMeta } from "../../src/entities/interview/model/types";
import type { RecordingSession } from "../../src/entities/recording/model/types";

// Intent source: SYST-60 part 1, "Save the interview while it runs, and offer to resume it on the next open",
// and the captain's care condition that existing saved interviews keep opening.

const T0 = Date.parse("2026-12-02T18:00:00.000Z");
const meta: InterviewMeta = { questionTitle: "Design a URL shortener", question: "Design a URL shortener.", level: "Senior", mode: "typed" };
const scene = { elements: [], appState: { theme: "light", viewBackgroundColor: "#ffffff" } };

// The Recorder writes through the window bridge; this collects what it would have written.
let writes: RecordingSession[] = [];
beforeEach(() => {
  writes = [];
  vi.stubGlobal("window", { recordingAPI: { save: async (_canvasId: string, session: RecordingSession) => void writes.push(session) } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A draft taken from a real recorder 60 s into a typed interview that has a chat turn and a caption. */
async function draftAtOneMinute(): Promise<InterviewDraft> {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  const recorder = new Recorder();
  await recorder.start("canvas-1", "Design a URL shortener", scene, false, meta.question, meta);
  vi.setSystemTime(T0 + 20_000);
  recorder.recordCustomEvent("candidate_question", "[text] What scale should I design for?");
  vi.setSystemTime(T0 + 60_000);
  recorder.recordCustomEvent("interviewer_response", "About 100M new links a month.");
  const draft = recorder.draftSnapshot({
    messages: [
      { role: "user", text: "What scale should I design for?", timestamp: new Date(T0 + 20_000).toISOString(), elapsedMs: 20_000, source: "text" },
      { role: "assistant", text: "About 100M new links a month.", timestamp: new Date(T0 + 60_000).toISOString(), elapsedMs: 60_000, source: "text" },
    ],
    captions: [{ role: "assistant", text: "Welcome.", startMs: 1_000, endMs: 3_000 }],
  });
  // What reaches disk is JSON, so the draft the app resumes from is a parsed one.
  return parseInterviewDraft(JSON.parse(JSON.stringify(draft)))!;
}

describe("a running interview as a draft", () => {
  it("resumes on the same clock: the time the app was closed counts for nothing", async () => {
    const draft = await draftAtOneMinute();
    expect(draft.elapsedMs).toBe(60_000);

    // The app is closed for ten minutes, then the interview is resumed and runs 30 more seconds.
    vi.setSystemTime(T0 + 11 * 60_000);
    const resumed = new Recorder();
    await resumed.restoreInterview(draft, scene, null, false);
    expect(resumed.sessionId).toBe(draft.sessionId);
    expect(resumed.elapsedMs()).toBe(60_000);
    vi.setSystemTime(T0 + 11 * 60_000 + 30_000);
    resumed.recordCustomEvent("candidate_question", "[text] Which database?");
    const session = await resumed.stop(scene, { transcript: [] });

    expect(session?.durationMs).toBe(90_000);
    expect(session?.startedAt).toBe(draft.startedAt);
    expect(session?.schemaVersion).toBe("1.5");
    expect(session?.resumes).toEqual([{ atMs: 60_000, resumedAt: new Date(T0 + 11 * 60_000).toISOString() }]);
    expect(session?.events.map((e) => [e.seq, e.elapsedMs, e.action])).toEqual([
      [1, 20_000, "candidate_question"],
      [2, 60_000, "interviewer_response"],
      [3, 90_000, "candidate_question"],
    ]);
    expect(writes).toHaveLength(1);
    expect(writes[0].interview).toEqual(meta);
  });

  it("keeps audio recorded before the interruption and says how long it was cut off", async () => {
    const draft = { ...(await draftAtOneMinute()), audio: { mimeType: "audio/webm", savedMs: 58_000 } };
    expect(resumeAudioGap(draft)).toEqual({ startMs: 58_000, endMs: 60_000 });

    const resumed = new Recorder();
    await resumed.restoreInterview(draft, scene, new Blob(["earlier-audio"], { type: "audio/webm" }), false);
    const session = await resumed.stop(scene);

    expect(session?.hasAudio).toBe(true);
    expect(session?.audioMimeType).toBe("audio/webm");
    expect(await session?.audioBlob?.text()).toBe("earlier-audio");
    expect(session?.audioGaps).toEqual([{ startMs: 58_000, endMs: 60_000 }]);
  });

  it("puts audio recorded only after the resume at the resume point, not at the start of the interview", async () => {
    const draft = await draftAtOneMinute();
    expect(draft.audio).toBeNull();
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } });
    const resumed = new Recorder();
    // The audio recorder is real code over browser media APIs that do not exist here; a stand-in that starts is enough to reach the gap.
    (resumed as unknown as { audioRecorder: { start: () => Promise<void> } }).audioRecorder.start = async () => undefined;
    await resumed.restoreInterview({ ...draft, audioGaps: [{ startMs: 5_000, endMs: 8_000 }] }, scene, null, true);
    const gaps = (resumed as unknown as { audioGaps: unknown }).audioGaps;
    expect(gaps).toEqual([{ startMs: 0, endMs: 60_000 }]);
  });

  it("restores for feedback without recording anything new", async () => {
    const draft = await draftAtOneMinute();
    const resumed = new Recorder();
    await resumed.restoreInterview(draft, scene, null, false);
    const session = await resumed.stop(scene, { transcript: [] });
    expect(session?.hasAudio).toBe(false);
    expect(session?.audioBlob).toBeUndefined();
    expect(session?.audioGaps).toBeUndefined();
    expect(session?.events).toHaveLength(2);
  });

  it("starts the gap at a Speak session that was open at the save, not at the later audio end", () => {
    expect(resumeAudioGap({ audio: { mimeType: "audio/webm", savedMs: 58_000 }, elapsedMs: 60_000, openAudioGapStartMs: 40_000 })).toEqual({
      startMs: 40_000,
      endMs: 60_000,
    });
    expect(resumeAudioGap({ audio: null, elapsedMs: 60_000 })).toBeUndefined();
  });

  it("is not a draft unless it is whole, of this version, and named safely", async () => {
    const draft = await draftAtOneMinute();
    expect(parseInterviewDraft(draft)).toBeDefined();
    expect(parseInterviewDraft({ ...draft, draftVersion: 2 })).toBeUndefined();
    expect(parseInterviewDraft({ ...draft, sessionId: "../../etc" })).toBeUndefined();
    expect(parseInterviewDraft({ ...draft, interview: { ...draft.interview, level: "Principal" } })).toBeUndefined();
    expect(parseInterviewDraft({ ...draft, events: "none" })).toBeUndefined();
    expect(parseInterviewDraft(null)).toBeUndefined();
  });
});

describe("draft files", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "sdp-drafts-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const recordings = (canvas = "canvas-1") => path.join(root, canvas, "recordings");
  const names = async (canvas = "canvas-1") => (await readdir(recordings(canvas))).sort();

  // A saved 1.4 interview written the way the app wrote it before this change.
  async function putSavedInterview(canvas: string, id: string) {
    await mkdir(recordings(canvas), { recursive: true });
    await writeFile(
      path.join(recordings(canvas), `${id}.json`),
      JSON.stringify({ schemaVersion: "1.4", sessionId: id, canvasId: canvas, startedAt: "2026-11-30T10:00:00.000Z", durationMs: 600_000, kind: "interview", interview: meta }),
    );
  }

  it("lists an interrupted interview and loads it back with its audio", async () => {
    const draft = { ...(await draftAtOneMinute()), audio: { mimeType: "audio/webm", savedMs: 60_000 } };
    await appendDraftAudio(root, "canvas-1", draft.sessionId, new TextEncoder().encode("one-").buffer as ArrayBuffer);
    await appendDraftAudio(root, "canvas-1", draft.sessionId, new TextEncoder().encode("two").buffer as ArrayBuffer);
    expect(await saveDraft(root, "canvas-1", draft)).toEqual({ saved: true });

    const { drafts, unreadable } = await listDrafts(root);
    expect(unreadable).toBe(0);
    expect(drafts).toEqual([
      { sessionId: draft.sessionId, canvasId: "canvas-1", questionTitle: meta.questionTitle, level: "Senior", mode: "typed", startedAt: draft.startedAt, savedAt: draft.savedAt, elapsedMs: 60_000 },
    ]);
    const loaded = await loadDraft(root, "canvas-1", draft.sessionId);
    expect(loaded.draft.messages).toHaveLength(2);
    expect(new TextDecoder().decode(loaded.audio!)).toBe("one-two");
  });

  it("never shows a draft as a saved interview, and leaves saved interviews listing as before", async () => {
    await putSavedInterview("canvas-1", "old-1");
    const draft = await draftAtOneMinute();
    await saveDraft(root, "canvas-1", draft);

    const rows = await listInterviewSummaries(root);
    expect(rows.interviews.map((r) => r.sessionId)).toEqual(["old-1"]);
    expect(rows.unreadable).toBe(0);
    expect((await listDrafts(root)).drafts.map((d) => d.sessionId)).toEqual([draft.sessionId]);
    expect(await names()).toEqual([`${draft.sessionId}.draft`, "old-1.json"].sort());
  });

  it("keeps the last complete draft when a save is cut off, and counts a damaged draft without touching anything", async () => {
    const draft = await draftAtOneMinute();
    await saveDraft(root, "canvas-1", draft);
    // A write that died halfway leaves only the temporary file behind.
    await writeFile(path.join(recordings(), `${draft.sessionId}.draft.tmp`), '{"draftVersion":1,"sessionId":');
    await writeFile(path.join(recordings(), "broken.draft"), "{not json");
    await putSavedInterview("canvas-1", "old-1");

    const { drafts, unreadable } = await listDrafts(root);
    expect(drafts.map((d) => d.sessionId)).toEqual([draft.sessionId]);
    expect(unreadable).toBe(1);
    expect(await readFile(path.join(recordings(), "broken.draft"), "utf8")).toBe("{not json");
    expect((await listInterviewSummaries(root)).interviews.map((r) => r.sessionId)).toEqual(["old-1"]);
  });

  it("does not offer a draft whose interview was already saved, and refuses to write one for it", async () => {
    const draft = await draftAtOneMinute();
    await saveDraft(root, "canvas-1", draft);
    await putSavedInterview("canvas-1", draft.sessionId);
    expect((await listDrafts(root)).drafts).toEqual([]);

    // A save that arrives after the interview was written is refused.
    expect(await saveDraft(root, "canvas-1", { ...draft, elapsedMs: 61_000 })).toEqual({ saved: false });
    expect(JSON.parse(await readFile(path.join(recordings(), `${draft.sessionId}.draft`), "utf8")).elapsedMs).toBe(60_000);

    await discardDraft(root, "canvas-1", draft.sessionId);
    expect(await names()).toEqual([`${draft.sessionId}.json`]);
  });

  it("removes only that interview's draft files, and a write already on its way cannot bring the draft back", async () => {
    const first = await draftAtOneMinute();
    const other = { ...first, sessionId: "other-session" };
    await saveDraft(root, "canvas-1", first);
    await saveDraft(root, "canvas-1", other);
    await putSavedInterview("canvas-1", "old-1");

    const late = saveDraft(root, "canvas-1", first);
    await discardDraft(root, "canvas-1", first.sessionId);
    await late;
    expect(await saveDraft(root, "canvas-1", first)).toEqual({ saved: false });
    expect(await appendDraftAudio(root, "canvas-1", first.sessionId, new ArrayBuffer(4))).toEqual({ saved: false });

    expect(await names()).toEqual(["old-1.json", "other-session.draft"]);
  });

  it("refuses ids that could name a file outside the interview's folder", async () => {
    const draft = await draftAtOneMinute();
    await expect(saveDraft(root, "../outside", { ...draft, canvasId: "../outside" })).rejects.toThrow();
    await expect(appendDraftAudio(root, "canvas-1", "../../x", new ArrayBuffer(1))).rejects.toThrow(/invalid name/);
    await expect(discardDraft(root, "canvas-1", "a/b")).rejects.toThrow(/invalid name/);
    await expect(loadDraft(root, "..", "x")).rejects.toThrow(/invalid name/);
  });

  it("lists nothing when no interview was ever saved", async () => {
    expect(await listDrafts(path.join(root, "never-created"))).toEqual({ drafts: [], unreadable: 0 });
  });
});
