export const NOTE_KINDS = ["feature", "improvement", "fix", "removal"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** The order a note lists its changes in. */
export const NOTE_AREAS = [
  "Practice dashboard",
  "Interview",
  "Board",
  "Feedback and replay",
  "Tutor",
  "Settings and appearance",
  "Other changes",
] as const;
export type NoteArea = (typeof NOTE_AREAS)[number];

export const BODY_MAX_CHARS = 300;
export const PICTURE_MAX_WIDTH = 1600;
export const PICTURE_MAX_BYTES = 300 * 1024;
export const MAX_HIGHLIGHTS = 3;

export type NoteEntry = {
  id: string;
  kind: NoteKind;
  title: string;
  body?: string;
  area: NoteArea;
  /** 1 to 3: the author ranks the changes worth showing first. */
  highlight?: 1 | 2 | 3;
  /** File names under release-notes/images/, both required together. */
  pictures?: { light: string; dark: string };
};

/** One file under release-notes/changes/: the note of one pull request, or the reason it needs none. */
export type ChangeFile = {
  /** The day the change landed, YYYY-MM-DD. */
  date: string;
  entries: NoteEntry[];
  exclusions: { reason: string }[];
};

/** A change file packed into a build, with the picture file names turned into addresses. */
export type PackedNote = {
  id: string;
  date: string;
  entries: (Omit<NoteEntry, "pictures"> & { pictures?: { light: string; dark: string } })[];
};

/** What vite.config.ts stamps on a build. */
export type BuildStamp = { version: string; commit: string; date: string };
