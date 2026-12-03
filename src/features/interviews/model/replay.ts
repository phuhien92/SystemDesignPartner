import type { TranscriptTurn } from "../../../entities/interview/model/types";
import type { InteractionEvent, RecordingSession } from "../../../entities/recording/model/types";
import type { ExcalidrawElementData } from "../../../shared/types";

type Element = Record<string, unknown> & { id: string };

const BOARD_ACTIONS = new Set<InteractionEvent["action"]>([
  "element_created",
  "element_deleted",
  "element_moved",
  "element_resized",
  "element_rotated",
  "element_restyled",
  "element_reshaped",
  "text_edited",
  "scene_cleared",
]);

/** Replay length on the session clock, which already leaves paused time out. */
export function replayDurationMs(session: RecordingSession): number {
  const last = session.transcript?.at(-1)?.endMs ?? 0;
  return Math.max(0, session.durationMs, last);
}

export function clampReplayMs(session: RecordingSession, ms: number): number {
  return Math.min(replayDurationMs(session), Math.max(0, Math.round(ms)));
}

/**
 * The board as it stood at `ms` on the session clock. Events carry the element id, so what is on the board
 * follows create, delete and clear events; an element's look is the newest snapshot at or before `ms`. Snapshots
 * are partial (no id or version), so they are laid over the final scene's copy of the element. Interviews keep a
 * snapshot on every board event; a recording that kept only every tenth shows the nearest known look.
 */
export function boardAt(session: RecordingSession, ms: number): ExcalidrawElementData[] {
  const events = session.events.filter((e) => BOARD_ACTIONS.has(e.action));
  const finalById = new Map<string, Element>();
  for (const el of session.finalScene.elements as unknown as Element[]) {
    if (el && typeof el.id === "string") finalById.set(el.id, el);
  }

  const visible = new Map<string, boolean>();
  const firstEvent = new Map<string, InteractionEvent>();
  for (const e of events) {
    if (e.elementId && !firstEvent.has(e.elementId)) firstEvent.set(e.elementId, e);
  }
  // Present before the first event touching them (the question), so on the board from the start.
  // The final scene's order is the stacking order; elements deleted before the end come after it.
  for (const id of finalById.keys()) visible.set(id, true);
  for (const [id, e] of firstEvent) visible.set(id, e.action !== "element_created");

  const look = new Map<string, { at: Record<string, unknown> | undefined; after: Record<string, unknown> | undefined }>();
  const types = new Map<string, string>();
  for (const e of events) {
    const t = e.elapsedMs ?? 0;
    if (e.elementId && e.elementType) types.set(e.elementId, e.elementType);
    if (e.action === "scene_cleared") {
      if (t <= ms) for (const id of visible.keys()) visible.set(id, false);
      continue;
    }
    if (!e.elementId) continue;
    if (t <= ms) {
      if (e.action === "element_created") visible.set(e.elementId, true);
      if (e.action === "element_deleted") visible.set(e.elementId, false);
    }
    if (e.snapshot) {
      const entry = look.get(e.elementId) ?? { at: undefined, after: undefined };
      if (t <= ms) entry.at = e.snapshot;
      else if (!entry.after) entry.after = e.snapshot;
      look.set(e.elementId, entry);
    }
  }

  const out: ExcalidrawElementData[] = [];
  for (const [id, shown] of visible) {
    if (!shown) continue;
    const snap = look.get(id);
    const fields = snap?.at ?? snap?.after;
    const base = finalById.get(id) ?? { id, type: types.get(id) ?? fields?.type };
    const merged = { ...base, ...(fields ?? {}) } as Element;
    if (merged.type === "text" && String(merged.text ?? "").trim() === "") continue;
    if (typeof merged.type !== "string") continue;
    out.push(merged as unknown as ExcalidrawElementData);
  }
  return out;
}

export type TranscriptAt = { turns: TranscriptTurn[]; currentIndex: number };

/** Turns said by `ms`, and the newest one (-1 before the first). */
export function transcriptAt(session: RecordingSession, ms: number): TranscriptAt {
  const turns = session.transcript ?? [];
  let currentIndex = -1;
  turns.forEach((t, i) => {
    if (t.startMs <= ms) currentIndex = i;
  });
  return { turns: turns.slice(0, currentIndex + 1), currentIndex };
}
