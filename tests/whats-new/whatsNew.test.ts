import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { claimWhatsNew, lastWhatsNew } from "../../electron/whatsNew";
import { decideDelivery, parseRecord, type WhatsNewRecord } from "../../src/features/whats-new/model/delivery";
import { buildNoteView } from "../../src/features/whats-new/model/note";
import type { BuildStamp, PackedNote } from "../../src/features/whats-new/model/types";
import { validateChangeFile } from "../../src/features/whats-new/model/validate";
import { ledgerErrors, parseNameStatus, pngSize, validateAll } from "../../scripts/release-notes/lib";

// Intent source: the approved plan of SYST-132, part whats-new-note: a build with unseen notes announces them
// once on the practice dashboard; a first install shows nothing; every pull request adds a note or an exclusion.

const build: BuildStamp = { version: "1.0.0", commit: "e4f5a6b", date: "2026-12-04" };
const earlier = { commit: "a1b2c3d", date: "2026-12-02" };
const ids = ["2026-12-02-a", "2026-12-03-b", "2026-12-04-c"];

describe("which notes a launch shows", () => {
  it("shows nothing on a first install and records every note as seen", () => {
    const d = decideDelivery(ids, { kind: "missing" }, false, build);
    expect(d.show).toEqual([]);
    expect(d.write).toEqual({ schema: 1, seen: ids, build: { commit: "e4f5a6b", date: "2026-12-04" } });
  });

  it("shows every note once, from an earlier build, when saved data exists but no record does", () => {
    const d = decideDelivery(ids, { kind: "missing" }, true, build);
    expect(d.show).toEqual(ids);
    expect(d.from).toBeUndefined();
    expect(d.write?.seen).toEqual(ids);
  });

  it("shows only the notes never shown, and saves their ids in the same write", () => {
    const record: WhatsNewRecord = { schema: 1, seen: ids.slice(0, 2), build: earlier };
    const d = decideDelivery(ids, { kind: "ok", record }, true, build);
    expect(d.show).toEqual(["2026-12-04-c"]);
    expect(d.from).toEqual(earlier);
    expect(d.write?.seen).toEqual(ids);
    expect(d.write?.last).toEqual({ ids: ["2026-12-04-c"], from: earlier, to: { commit: "e4f5a6b", date: "2026-12-04" } });
  });

  it("shows nothing and writes nothing when every note was shown", () => {
    const record: WhatsNewRecord = { schema: 1, seen: ids, build: earlier };
    expect(decideDelivery(ids, { kind: "ok", record }, true, build)).toEqual({ show: [] });
  });

  it("shows nothing in an older build whose catalog the record has already passed, and keeps the newer ids", () => {
    const record: WhatsNewRecord = { schema: 1, seen: [...ids, "2026-12-09-z"], build: earlier };
    const d = decideDelivery(ids.slice(0, 2), { kind: "ok", record }, true, build);
    expect(d).toEqual({ show: [] });
  });

  it("shows nothing and writes nothing when the record is unreadable", () => {
    expect(decideDelivery(ids, { kind: "unreadable" }, true, build)).toEqual({ show: [] });
  });

  it.each([
    ["not JSON", "{oops"],
    ["another schema", JSON.stringify({ schema: 2, seen: [], build: earlier })],
    ["a seen list of numbers", JSON.stringify({ schema: 1, seen: [1], build: earlier })],
    ["no build", JSON.stringify({ schema: 1, seen: [] })],
  ])("reads a record that is %s as unreadable", (_name, text) => {
    expect(parseRecord(text)).toEqual({ kind: "unreadable" });
  });
});

describe("the record on disk", () => {
  const fresh = () => mkdtemp(path.join(os.tmpdir(), "sdp-whats-new-"));

  it("is written once and never shows a note twice across launches", async () => {
    const dir = await fresh();
    await withSavedCanvas(dir);
    const first = await claimWhatsNew(dir, ids.slice(0, 2), build, true);
    expect(first.show).toEqual(ids.slice(0, 2));
    const again = await claimWhatsNew(dir, ids.slice(0, 2), build, true);
    expect(again.show).toEqual([]);
    const next = await claimWhatsNew(dir, ids, build, true);
    expect(next.show).toEqual(["2026-12-04-c"]);
    expect((await lastWhatsNew(dir))?.ids).toEqual(["2026-12-04-c"]);
  });

  it("leaves an unreadable record untouched and shows nothing", async () => {
    const dir = await fresh();
    await withSavedCanvas(dir);
    await writeFile(path.join(dir, "whats-new.json"), "{broken", "utf8");
    expect((await claimWhatsNew(dir, ids, build, true)).show).toEqual([]);
    expect(await readFile(path.join(dir, "whats-new.json"), "utf8")).toBe("{broken");
  });

  it("records nothing for a build run from source", async () => {
    const dir = await fresh();
    expect((await claimWhatsNew(dir, ids, build, false)).show).toEqual([]);
    await expect(readFile(path.join(dir, "whats-new.json"), "utf8")).rejects.toThrow();
  });

  it("treats a first launch with no saved canvases as a first install", async () => {
    const dir = await fresh();
    expect((await claimWhatsNew(dir, ids, build, true)).show).toEqual([]);
    expect(JSON.parse(await readFile(path.join(dir, "whats-new.json"), "utf8")).seen).toEqual(ids);
  });
});

async function withSavedCanvas(dir: string) {
  await mkdir(path.join(dir, "canvases"), { recursive: true });
  await writeFile(path.join(dir, "canvases", "index.json"), JSON.stringify({ canvases: [{ id: "c1" }] }), "utf8");
}

const entry = (id: string, over: Partial<PackedNote["entries"][number]> = {}): PackedNote["entries"][number] => ({
  id,
  kind: "fix",
  title: `Title ${id}`,
  area: "Interview",
  ...over,
});

describe("the note a launch builds", () => {
  const notes: PackedNote[] = [
    { id: "2026-12-02-a", date: "2026-12-02", entries: [entry("a1", { kind: "feature", area: "Tutor", highlight: 2 }), entry("a2", { area: "Practice dashboard" })] },
    { id: "2026-12-03-b", date: "2026-12-03", entries: [entry("b1", { kind: "removal", highlight: 1 }), entry("b2", { highlight: 3 }), entry("b3", { highlight: 3 })] },
  ];

  it("ranks the highlights, keeps three, and groups every change by area in the set order", () => {
    const view = buildNoteView(notes, { from: { date: "2026-12-02" }, to: { date: "2026-12-04" } });
    expect(view.highlights.map((e) => e.id)).toEqual(["b1", "a1", "b2"]);
    expect(view.total).toBe(5);
    expect(view.groups.map((g) => g.area)).toEqual(["Practice dashboard", "Interview", "Tutor"]);
    expect(view.title).toBe("What’s new in the Dec 4 build");
    expect(view.range).toBe("From the Dec 2 build to the Dec 4 build");
    expect(view.summary).toBe("5 changes: 1 new, 3 fixed, 1 removed.");
  });

  it("says an earlier build when the start is unknown", () => {
    expect(buildNoteView(notes, { to: { date: "2026-12-04" } }).range).toBe("From an earlier build to the Dec 4 build");
  });
});

describe("a change file", () => {
  const good = { date: "2026-12-04", entries: [{ id: "x", kind: "fix", title: "T", area: "Board" }], exclusions: [] };

  it("passes with one entry, or with one exclusion", () => {
    expect(validateChangeFile(good)).toEqual([]);
    expect(validateChangeFile({ date: "2026-12-04", entries: [], exclusions: [{ reason: "Test-only change." }] })).toEqual([]);
  });

  it("is refused with neither", () => {
    expect(validateChangeFile({ date: "2026-12-04", entries: [], exclusions: [] })[0]).toMatch(/entry .* or an exclusion/);
  });

  it("refuses a body over 300 characters, an unknown area, and a lead highlight without pictures", () => {
    const bad = { ...good, entries: [{ ...good.entries[0], body: "x".repeat(301), area: "Elsewhere", highlight: 1 }] };
    const errors = validateChangeFile(bad).join("\n");
    expect(errors).toMatch(/body must be text of at most 300/);
    expect(errors).toMatch(/area must be one of/);
    expect(errors).toMatch(/lead highlight/);
  });

  it("passes for every change file in the repository, and its pictures obey the size rules", () => {
    expect(validateAll(path.resolve(__dirname, "../.."))).toEqual([]);
  });

  it("reads a PNG's size from its header", () => {
    const header = new Uint8Array(24);
    header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    new DataView(header.buffer).setUint32(16, 1280);
    new DataView(header.buffer).setUint32(20, 832);
    expect(pngSize(header)).toEqual({ width: 1280, height: 832 });
    expect(pngSize(new Uint8Array(24))).toBeUndefined();
  });
});

describe("the pull request check", () => {
  const diff = (lines: string[]) => parseNameStatus(lines.join("\n"));

  it("passes when the pull request adds a change file", () => {
    expect(ledgerErrors(diff(["M\tsrc/App.tsx", "A\trelease-notes/changes/2026-12-05-fix-x.json"]))).toEqual([]);
  });

  it("fails when it adds none, even if it edits an older one", () => {
    const errors = ledgerErrors(diff(["M\tsrc/App.tsx", "M\trelease-notes/changes/2026-12-02-a.json"]));
    expect(errors[0]).toBe("This pull request adds no file under release-notes/changes/.");
  });

  it("counts a renamed file by its new path", () => {
    expect(ledgerErrors(diff(["R100\told/a.json\trelease-notes/changes/2026-12-05-b.json"]))).toEqual([]);
  });
});
