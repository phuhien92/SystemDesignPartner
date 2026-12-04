import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  decideDelivery,
  parseRecord,
  type RecordState,
  type ShownNote,
} from "../src/features/whats-new/model/delivery";
import type { BuildStamp } from "../src/features/whats-new/model/types";

export type WhatsNewClaim = { show: string[]; from?: { commit: string; date: string } };

const recordPath = (userData: string) => path.join(userData, "whats-new.json");

async function readState(userData: string): Promise<RecordState> {
  const file = recordPath(userData);
  if (!existsSync(file)) return { kind: "missing" };
  try {
    return parseRecord(await readFile(file, "utf8"));
  } catch {
    return { kind: "unreadable" };
  }
}

/** Saved canvases are the sign that this install was used before it had a record. */
async function hasSavedData(userData: string): Promise<boolean> {
  try {
    const index = JSON.parse(await readFile(path.join(userData, "canvases", "index.json"), "utf8")) as { canvases?: unknown };
    return Array.isArray(index.canvases) && index.canvases.length > 0;
  } catch {
    return false;
  }
}

/**
 * Decides which notes to show on this launch and records them as seen in the same write. `record` is false
 * for builds run from source, which must not use up a note before an installed build can show it.
 */
export async function claimWhatsNew(
  userData: string,
  ids: string[],
  build: BuildStamp,
  record: boolean,
): Promise<WhatsNewClaim> {
  if (!record) return { show: [] };
  const delivery = decideDelivery(ids, await readState(userData), await hasSavedData(userData), build);
  if (delivery.write) {
    await mkdir(userData, { recursive: true });
    // Written beside and renamed, so a crash leaves the old record whole rather than half a file.
    const temp = `${recordPath(userData)}.tmp`;
    await writeFile(temp, JSON.stringify(delivery.write, null, 2), { encoding: "utf8", mode: 0o600 });
    await rename(temp, recordPath(userData));
  }
  return { show: delivery.show, from: delivery.from };
}

/** The note the last launch showed, for Help and Settings to open again. */
export async function lastWhatsNew(userData: string): Promise<ShownNote | null> {
  const state = await readState(userData);
  return state.kind === "ok" ? (state.record.last ?? null) : null;
}
