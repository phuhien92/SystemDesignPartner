import type { BuildStamp } from "./types";

type BuildRef = { commit: string; date: string };

/** userData/whats-new.json. */
export type WhatsNewRecord = {
  schema: 1;
  /** Every note id that has been shown, or that predates a first install. Only ever grows. */
  seen: string[];
  /** The build that last wrote the record: the left end of the next range line. */
  build: BuildRef;
  /** What the last note showed, so Help and Settings can open it again. */
  last?: ShownNote;
};

export type ShownNote = {
  ids: string[];
  /** The build the note spans from; absent when the earlier build is not known. */
  from?: BuildRef;
  to: BuildRef;
};

/** A record the app cannot use is left on disk and nothing is shown. */
export type RecordState = { kind: "missing" } | { kind: "unreadable" } | { kind: "ok"; record: WhatsNewRecord };

export type Delivery = {
  /** The note ids to show now, in catalog order. */
  show: string[];
  from?: BuildRef;
  /** The record to write, or undefined when nothing changes. */
  write?: WhatsNewRecord;
};

const stampOf = (build: BuildStamp): BuildRef => ({ commit: build.commit, date: build.date });

/**
 * Which notes a launch shows. A first install (no record, nothing saved) shows nothing and records every
 * note as seen. A record-less install that has saved data shows every note once, from "an earlier build".
 * Otherwise only notes absent from `seen` show, and they are added to `seen` in the same write, so a note
 * is never shown twice. An older build's catalog has no unseen ids, so it shows nothing and writes nothing.
 */
export function decideDelivery(
  catalogIds: readonly string[],
  state: RecordState,
  hasSavedData: boolean,
  build: BuildStamp,
): Delivery {
  if (state.kind === "unreadable") return { show: [] };

  if (state.kind === "missing") {
    if (!hasSavedData) {
      return { show: [], write: { schema: 1, seen: [...catalogIds], build: stampOf(build) } };
    }
    return {
      show: [...catalogIds],
      write: {
        schema: 1,
        seen: [...catalogIds],
        build: stampOf(build),
        last: { ids: [...catalogIds], to: stampOf(build) },
      },
    };
  }

  const { record } = state;
  const seen = new Set(record.seen);
  const show = catalogIds.filter((id) => !seen.has(id));
  if (show.length === 0) return { show: [] };
  return {
    show,
    from: record.build,
    write: {
      schema: 1,
      seen: [...record.seen, ...show],
      build: stampOf(build),
      last: { ids: show, from: record.build, to: stampOf(build) },
    },
  };
}

function isBuildRef(value: unknown): value is BuildRef {
  const s = value as Partial<BuildRef> | null;
  return typeof s === "object" && s !== null && typeof s.commit === "string" && typeof s.date === "string";
}

export function parseRecord(text: string): RecordState {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { kind: "unreadable" };
  }
  const r = value as Partial<WhatsNewRecord> | null;
  if (
    typeof r !== "object" || r === null || r.schema !== 1 || !Array.isArray(r.seen) ||
    !r.seen.every((id) => typeof id === "string") || !isBuildRef(r.build)
  ) {
    return { kind: "unreadable" };
  }
  const last = r.last;
  if (last !== undefined && !(Array.isArray(last.ids) && isBuildRef(last.to) && (last.from === undefined || isBuildRef(last.from)))) {
    return { kind: "unreadable" };
  }
  return { kind: "ok", record: r as WhatsNewRecord };
}
