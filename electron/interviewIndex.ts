import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  HIRE_DECISIONS,
  INTERVIEW_LEVELS,
  type InterviewSummary,
} from "../src/entities/interview/model/types";

async function readJson(file: string): Promise<Record<string, any> | undefined> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    return typeof parsed === "object" && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One row per saved interview across every canvas. Files that cannot be read are skipped so one bad file
 * does not hide the rest; plain recordings (no interview block) are not interviews and never listed.
 */
export async function listInterviewSummaries(canvasesRoot: string): Promise<InterviewSummary[]> {
  let canvasIds: string[];
  try {
    canvasIds = (await readdir(canvasesRoot, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }

  const rows = await Promise.all(
    canvasIds.map(async (canvasId) => {
      const dir = path.join(canvasesRoot, canvasId, "recordings");
      let names: string[];
      try {
        names = await readdir(dir);
      } catch {
        return [];
      }
      const sessions = names.filter((n) => n.endsWith(".json") && !n.includes(".judge."));
      const found = await Promise.all(
        sessions.map(async (name): Promise<InterviewSummary | undefined> => {
          const session = await readJson(path.join(dir, name));
          const meta = session?.interview;
          if (!session || session.kind !== "interview" || !meta) return undefined;
          if (typeof session.sessionId !== "string" || typeof session.startedAt !== "string") return undefined;
          const level = INTERVIEW_LEVELS.find((l) => l === meta.level);
          if (!level || (meta.mode !== "typed" && meta.mode !== "speak")) return undefined;
          const judge = await readJson(path.join(dir, `${session.sessionId}.judge.json`));
          const decision = HIRE_DECISIONS.find((d) => d === judge?.decision);
          return {
            sessionId: session.sessionId,
            canvasId,
            questionTitle: String(meta.questionTitle ?? ""),
            startedAt: session.startedAt,
            durationMs: Number(session.durationMs) || 0,
            level,
            mode: meta.mode,
            ...(decision ? { decision } : {}),
          };
        }),
      );
      return found.filter((row): row is InterviewSummary => row !== undefined);
    }),
  );

  return rows.flat().sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
}
