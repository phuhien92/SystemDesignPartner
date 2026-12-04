import type { ChangeFile, PackedNote } from "./types";

// Vite packs every change file and picture into the build, so a build carries exactly the notes it was made with.
const changeFiles = import.meta.glob("../../../../release-notes/changes/*.json", { eager: true, import: "default" }) as Record<
  string,
  ChangeFile
>;
const pictureUrls = import.meta.glob("../../../../release-notes/images/*.png", { eager: true, query: "?url", import: "default" }) as Record<
  string,
  string
>;

const pictureUrl = (name: string) =>
  Object.entries(pictureUrls).find(([file]) => file.endsWith(`/${name}`))?.[1] ?? "";

/** Oldest first. A file with only exclusions has nothing to announce and is left out. */
export const catalog: PackedNote[] = Object.entries(changeFiles)
  .map(([file, change]) => ({
    id: file.slice(file.lastIndexOf("/") + 1, -".json".length),
    date: change.date,
    entries: change.entries.map((entry) => ({
      ...entry,
      pictures: entry.pictures && { light: pictureUrl(entry.pictures.light), dark: pictureUrl(entry.pictures.dark) },
    })),
  }))
  .filter((note) => note.entries.length > 0)
  .sort((a, b) => (a.id < b.id ? -1 : 1));

export const build = __SDP_BUILD__;
