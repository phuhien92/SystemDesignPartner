import {
  MAX_HIGHLIGHTS,
  NOTE_AREAS,
  type NoteArea,
  type NoteKind,
  type PackedNote,
} from "./types";

export type ShownEntry = PackedNote["entries"][number];

export type NoteView = {
  title: string;
  range: string;
  summary: string;
  highlights: ShownEntry[];
  total: number;
  groups: { area: NoteArea; entries: ShownEntry[] }[];
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 4 build" from "2026-12-04". Reads the digits, so the viewer's time zone cannot move the day. */
export function buildLabel(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  return `${MONTHS[month - 1]} ${day} build`;
}

const SUMMARY_WORDS: Record<NoteKind, string> = {
  feature: "new",
  improvement: "improved",
  fix: "fixed",
  removal: "removed",
};

function summarize(entries: readonly ShownEntry[]): string {
  const counts: Record<NoteKind, number> = { feature: 0, improvement: 0, fix: 0, removal: 0 };
  for (const e of entries) counts[e.kind] += 1;
  const parts = (Object.keys(counts) as NoteKind[])
    .filter((k) => counts[k] > 0)
    .map((k) => `${counts[k]} ${SUMMARY_WORDS[k]}`);
  return `${entries.length} ${entries.length === 1 ? "change" : "changes"}: ${parts.join(", ")}.`;
}

/**
 * The note for a set of packed notes. Highlights are the best-ranked entries (newest note first on a tie),
 * at most three; every entry, highlights included, sits behind "All N changes" grouped by area.
 */
export function buildNoteView(
  notes: readonly PackedNote[],
  span: { from?: { date: string }; to: { date: string } },
): NoteView {
  const newestFirst = [...notes].sort((a, b) => (a.id < b.id ? 1 : -1));
  const entries = newestFirst.flatMap((n) => n.entries);
  const highlights = entries
    .filter((e) => e.highlight !== undefined)
    .sort((a, b) => (a.highlight as number) - (b.highlight as number))
    .slice(0, MAX_HIGHLIGHTS);
  const groups = NOTE_AREAS.map((area) => ({ area, entries: entries.filter((e) => e.area === area) })).filter(
    (g) => g.entries.length > 0,
  );
  const to = buildLabel(span.to.date);
  return {
    title: `What’s new in the ${to}`,
    range: span.from ? `From the ${buildLabel(span.from.date)} to the ${to}` : `From an earlier build to the ${to}`,
    summary: summarize(entries),
    highlights,
    total: entries.length,
    groups,
  };
}
