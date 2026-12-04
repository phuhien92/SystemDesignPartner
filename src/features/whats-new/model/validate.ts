import {
  BODY_MAX_CHARS,
  NOTE_AREAS,
  NOTE_KINDS,
  type ChangeFile,
} from "./types";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/** The mistakes in one change file, as sentences a contributor can act on. Empty means valid. */
export function validateChangeFile(value: unknown): string[] {
  if (!isObject(value)) return ["The file must hold one JSON object."];
  const errors: string[] = [];

  if (typeof value.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.date) || Number.isNaN(Date.parse(value.date))) {
    errors.push("date must be a day written YYYY-MM-DD.");
  }
  if (!Array.isArray(value.entries)) errors.push("entries must be a list (empty when the change has an exclusion).");
  if (!Array.isArray(value.exclusions)) errors.push("exclusions must be a list (empty when the change has an entry).");
  if (errors.length > 0) return errors;

  const entries = value.entries as unknown[];
  const exclusions = value.exclusions as unknown[];
  if (entries.length === 0 && exclusions.length === 0) {
    errors.push("Add an entry that says what changed for a person, or an exclusion that says why nobody would notice.");
  }
  if (entries.length > 0 && exclusions.length > 0) {
    errors.push("A change has entries or exclusions, not both.");
  }

  exclusions.forEach((exclusion, i) => {
    if (!isObject(exclusion) || !nonEmpty(exclusion.reason)) errors.push(`exclusions[${i}] needs a reason.`);
  });

  const seen = new Set<string>();
  entries.forEach((entry, i) => {
    const at = `entries[${i}]`;
    if (!isObject(entry)) {
      errors.push(`${at} must be an object.`);
      return;
    }
    if (!nonEmpty(entry.id) || !/^[a-z0-9-]+$/.test(entry.id)) errors.push(`${at}.id must be lowercase letters, digits and hyphens.`);
    else if (seen.has(entry.id)) errors.push(`${at}.id repeats "${entry.id}".`);
    else seen.add(entry.id);
    if (!(NOTE_KINDS as readonly unknown[]).includes(entry.kind)) errors.push(`${at}.kind must be one of ${NOTE_KINDS.join(", ")}.`);
    if (!nonEmpty(entry.title)) errors.push(`${at}.title is required.`);
    if (entry.body !== undefined && (typeof entry.body !== "string" || entry.body.length > BODY_MAX_CHARS)) {
      errors.push(`${at}.body must be text of at most ${BODY_MAX_CHARS} characters.`);
    }
    if (!(NOTE_AREAS as readonly unknown[]).includes(entry.area)) errors.push(`${at}.area must be one of ${NOTE_AREAS.join(", ")}.`);
    if (entry.highlight !== undefined && ![1, 2, 3].includes(entry.highlight as number)) errors.push(`${at}.highlight must be 1, 2 or 3.`);
    if (entry.pictures !== undefined) {
      const p = entry.pictures;
      if (!isObject(p) || !nonEmpty(p.light) || !nonEmpty(p.dark)) errors.push(`${at}.pictures needs both a light and a dark file.`);
      else if (![p.light, p.dark].every((f) => /^[A-Za-z0-9._-]+\.png$/.test(f as string))) {
        errors.push(`${at}.pictures must name PNG files under release-notes/images/.`);
      }
    }
    if (entry.highlight === 1 && entry.pictures === undefined) {
      errors.push(`${at} is the lead highlight, so it needs a light and a dark picture.`);
    }
    if (entry.pictures !== undefined && entry.highlight === undefined) {
      errors.push(`${at} has pictures but no highlight rank; only a highlight shows pictures.`);
    }
  });

  return errors;
}

export function parseChangeFile(value: unknown): ChangeFile {
  const errors = validateChangeFile(value);
  if (errors.length > 0) throw new Error(errors.join(" "));
  return value as ChangeFile;
}
