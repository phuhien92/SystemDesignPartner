import { appendFile, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  isSafeId,
  parseInterviewDraft,
  summarizeInterviewDraft,
  type InterviewDraft,
  type InterviewDraftSummary,
} from "../src/features/interviews/model/draft";

// A draft is the running interview, kept so it survives a close, a quit or a crash. Its files end in .draft and
// .draft-audio, never .json, so every reader of saved recordings (this version's and older ones) skips them.

const recordingsDir = (root: string, canvasId: string) => path.join(root, canvasId, "recordings");
const draftPath = (root: string, canvasId: string, sessionId: string) => path.join(recordingsDir(root, canvasId), `${sessionId}.draft`);
const audioPath = (root: string, canvasId: string, sessionId: string) => path.join(recordingsDir(root, canvasId), `${sessionId}.draft-audio`);
const finishedPath = (root: string, canvasId: string, sessionId: string) => path.join(recordingsDir(root, canvasId), `${sessionId}.json`);

// Saves, audio appends and discards for one interview take turns, so a write that was already on its way
// cannot bring a discarded draft back or put audio chunks out of order.
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = turn.then(work, work);
  turn = run.catch(() => undefined);
  return run;
}

// An interview that was ended or discarded in this run never gets a draft again.
const closed = new Set<string>();
const keyOf = (canvasId: string, sessionId: string) => `${canvasId}/${sessionId}`;

function requireIds(canvasId: unknown, sessionId: unknown): asserts canvasId is string {
  if (!isSafeId(canvasId) || !isSafeId(sessionId)) throw new Error("This interview draft has an invalid name.");
}

/** Writes the whole draft beside the previous one and swaps it in, so a crash leaves the last complete draft. */
export function saveDraft(root: string, canvasId: string, draft: unknown): Promise<{ saved: boolean }> {
  return inTurn(async () => {
    const parsed = parseInterviewDraft(draft);
    if (!parsed) throw new Error("The interview draft is not valid, so it was not saved.");
    requireIds(canvasId, parsed.sessionId);
    if (parsed.canvasId !== canvasId) throw new Error("The interview draft belongs to another canvas.");
    // A finished interview needs no draft, and one that was just ended must not get a late one.
    if (closed.has(keyOf(canvasId, parsed.sessionId)) || existsSync(finishedPath(root, canvasId, parsed.sessionId))) return { saved: false };
    await mkdir(recordingsDir(root, canvasId), { recursive: true });
    const target = draftPath(root, canvasId, parsed.sessionId);
    const temp = `${target}.tmp`;
    await writeFile(temp, JSON.stringify(parsed), "utf8");
    await rename(temp, target);
    return { saved: true };
  });
}

/** Adds recorded audio to the end of the draft's audio file. Bytes arrive in order, one call at a time. */
export function appendDraftAudio(root: string, canvasId: string, sessionId: string, bytes: ArrayBuffer): Promise<{ saved: boolean }> {
  return inTurn(async () => {
    requireIds(canvasId, sessionId);
    if (closed.has(keyOf(canvasId, sessionId)) || existsSync(finishedPath(root, canvasId, sessionId))) return { saved: false };
    await mkdir(recordingsDir(root, canvasId), { recursive: true });
    await appendFile(audioPath(root, canvasId, sessionId), Buffer.from(bytes));
    return { saved: true };
  });
}

export type DraftList = { drafts: InterviewDraftSummary[]; unreadable: number };

/**
 * Interrupted interviews across every canvas, newest save first. A draft whose interview was already saved is
 * not interrupted and is left out; one that cannot be read is counted, never hidden and never touched.
 */
export async function listDrafts(root: string): Promise<DraftList> {
  let canvasIds: string[];
  try {
    canvasIds = (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { drafts: [], unreadable: 0 };
    throw new Error(`The interrupted interviews could not be looked for (${(e as Error).message}).`);
  }
  const drafts: InterviewDraftSummary[] = [];
  let unreadable = 0;
  for (const canvasId of canvasIds) {
    if (!isSafeId(canvasId)) continue;
    let names: string[];
    try {
      names = (await readdir(recordingsDir(root, canvasId))).filter((n) => n.endsWith(".draft"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") unreadable += 1;
      continue;
    }
    for (const name of names) {
      const sessionId = name.slice(0, -".draft".length);
      let draft: InterviewDraft | undefined;
      try {
        draft = parseInterviewDraft(JSON.parse(await readFile(path.join(recordingsDir(root, canvasId), name), "utf8")));
      } catch {
        draft = undefined;
      }
      if (!draft || draft.sessionId !== sessionId || draft.canvasId !== canvasId) {
        unreadable += 1;
        continue;
      }
      if (existsSync(finishedPath(root, canvasId, sessionId))) continue;
      drafts.push(summarizeInterviewDraft(draft));
    }
  }
  drafts.sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
  return { drafts, unreadable };
}

/** The draft and the audio saved with it (null when none). Throws when the draft cannot be read. */
export async function loadDraft(root: string, canvasId: string, sessionId: string): Promise<{ draft: InterviewDraft; audio: ArrayBuffer | null }> {
  requireIds(canvasId, sessionId);
  const draft = parseInterviewDraft(JSON.parse(await readFile(draftPath(root, canvasId, sessionId), "utf8")));
  if (!draft || draft.sessionId !== sessionId || draft.canvasId !== canvasId) throw new Error("The interrupted interview could not be read.");
  if (!draft.audio || !existsSync(audioPath(root, canvasId, sessionId))) return { draft, audio: null };
  const buffer = await readFile(audioPath(root, canvasId, sessionId));
  return { draft, audio: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) };
}

/** Removes one interview's draft files and nothing else, and refuses any later save for it. */
export function discardDraft(root: string, canvasId: string, sessionId: string): Promise<void> {
  return inTurn(async () => {
    requireIds(canvasId, sessionId);
    closed.add(keyOf(canvasId, sessionId));
    await Promise.all(
      [draftPath(root, canvasId, sessionId), `${draftPath(root, canvasId, sessionId)}.tmp`, audioPath(root, canvasId, sessionId)].map((file) =>
        rm(file, { force: true }),
      ),
    );
  });
}
