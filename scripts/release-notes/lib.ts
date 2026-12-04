import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PICTURE_MAX_BYTES, PICTURE_MAX_WIDTH, type ChangeFile } from "../../src/features/whats-new/model/types";
import { validateChangeFile } from "../../src/features/whats-new/model/validate";

export const CHANGES_DIR = "release-notes/changes";
export const IMAGES_DIR = "release-notes/images";

/** Width and height from a PNG's header, or undefined when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((b, i) => bytes[i] !== b)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function pictureErrors(root: string, at: string, change: ChangeFile): string[] {
  const errors: string[] = [];
  for (const entry of change.entries) {
    if (!entry.pictures) continue;
    for (const theme of ["light", "dark"] as const) {
      const name = entry.pictures[theme];
      const file = path.join(root, IMAGES_DIR, name);
      const label = `${at} ${entry.id} ${theme} picture ${name}`;
      if (!existsSync(file)) {
        errors.push(`${label} is not in ${IMAGES_DIR}/.`);
        continue;
      }
      const bytes = readFileSync(file);
      if (bytes.length > PICTURE_MAX_BYTES) errors.push(`${label} is ${Math.ceil(bytes.length / 1024)} KB; the limit is ${PICTURE_MAX_BYTES / 1024} KB.`);
      const size = pngSize(bytes);
      if (!size) errors.push(`${label} is not a PNG.`);
      else if (size.width > PICTURE_MAX_WIDTH) errors.push(`${label} is ${size.width} px wide; the limit is ${PICTURE_MAX_WIDTH} px.`);
      else if (size.width <= size.height) errors.push(`${label} must be wider than tall (${size.width} x ${size.height}).`);
    }
  }
  return errors;
}

/** Every mistake in every change file under `root`, and in the pictures they name. */
export function validateAll(root: string): string[] {
  const dir = path.join(root, CHANGES_DIR);
  if (!existsSync(dir)) return [`${CHANGES_DIR}/ does not exist.`];
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => !f.startsWith(".")).sort()) {
    const at = `${CHANGES_DIR}/${file}`;
    if (!/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.json$/.test(file)) {
      errors.push(`${at}: name it YYYY-MM-DD-short-slug.json.`);
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
    } catch (error) {
      errors.push(`${at}: not valid JSON (${(error as Error).message}).`);
      continue;
    }
    const problems = validateChangeFile(value);
    errors.push(...problems.map((p) => `${at}: ${p}`));
    if (problems.length === 0) {
      const change = value as ChangeFile;
      if (!file.startsWith(change.date)) errors.push(`${at}: the file name must start with its date ${change.date}.`);
      for (const entry of change.entries) {
        if (ids.has(entry.id)) errors.push(`${at}: entry id "${entry.id}" is already used by another change.`);
        ids.add(entry.id);
      }
      errors.push(...pictureErrors(root, at, change));
    }
  }
  const unused = existsSync(path.join(root, IMAGES_DIR)) ? readdirSync(path.join(root, IMAGES_DIR)).filter((f) => f.endsWith(".png")) : [];
  const used = new Set<string>();
  for (const file of existsSync(dir) ? readdirSync(dir) : []) {
    try {
      const change = JSON.parse(readFileSync(path.join(dir, file), "utf8")) as ChangeFile;
      for (const e of change.entries ?? []) if (e.pictures) used.add(e.pictures.light).add(e.pictures.dark);
    } catch {
      // Already reported above.
    }
  }
  for (const picture of unused) if (!used.has(picture)) errors.push(`${IMAGES_DIR}/${picture} is used by no change.`);
  return errors;
}

export type ChangedFile = { status: string; path: string };

/** `git diff --name-status` lines as files; renames count as the new path being added. */
export function parseNameStatus(output: string): ChangedFile[] {
  return output
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [status, ...paths] = line.split("\t");
      return { status: status[0], path: paths[paths.length - 1] };
    });
}

/**
 * A pull request must add a change file: a note, or an exclusion with its reason. Editing an older file does
 * not count, so a note written for a past change cannot stand in for this one.
 */
export function ledgerErrors(changed: readonly ChangedFile[]): string[] {
  const added = changed.filter((f) => (f.status === "A" || f.status === "R") && f.path.startsWith(`${CHANGES_DIR}/`) && f.path.endsWith(".json"));
  if (added.length > 0) return [];
  return [
    `This pull request adds no file under ${CHANGES_DIR}/.`,
    "Add YYYY-MM-DD-short-slug.json there with an entry that says what changed for a person, or an exclusion with the reason nobody would notice (see docs/release-notes.md).",
  ];
}
