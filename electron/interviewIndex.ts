import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  HIRE_DECISIONS,
  INTERVIEW_LEVELS,
  type InterviewSummary,
} from "../src/entities/interview/model/types";
import type { JudgeReport } from "../src/entities/recording/model/types";
import { assertDisplayableFeedback } from "../src/features/interviews/model/feedback";

async function readJson(file: string): Promise<Record<string, any> | undefined> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    return typeof parsed === "object" && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}

const MAX_PARALLEL_READS = 8;

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * One row per saved interview across every canvas. Files that cannot be read are skipped so one bad file
 * does not hide the rest; plain recordings (no interview block) are not interviews and never listed.
 * A history folder that cannot be read throws, so the dashboard says so instead of showing an empty history.
 */
export type InterviewList = { interviews: InterviewSummary[]; unreadable: number };

export async function listInterviewSummaries(canvasesRoot: string): Promise<InterviewList> {
  let canvasIds: string[];
  try {
    canvasIds = (await readdir(canvasesRoot, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { interviews: [], unreadable: 0 };
    throw new Error(`The saved interviews folder could not be read (${(e as Error).message}).`);
  }

  // A canvas whose recordings folder cannot be read is counted, not hidden: its neighbors still list.
  let unreadable = 0;
  const rows = await mapLimited(
    canvasIds,
    MAX_PARALLEL_READS,
    async (canvasId) => {
      const dir = path.join(canvasesRoot, canvasId, "recordings");
      let names: string[];
      try {
        names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") unreadable += 1;
        return [];
      }
      const sessions = names.filter((n) => n.endsWith(".json") && !n.includes(".judge."));
      const found = await mapLimited(
        sessions,
        MAX_PARALLEL_READS,
        async (name): Promise<InterviewSummary | undefined> => {
          const session = await readJson(path.join(dir, name));
          const meta = session?.interview;
          if (!session || session.kind !== "interview" || !meta) return undefined;
          if (typeof session.sessionId !== "string" || typeof session.startedAt !== "string") return undefined;
          // The file name and the canvas folder are the identity the dashboard opens it by; a copy that says otherwise is not listed.
          if (name !== `${session.sessionId}.json` || (session.canvasId !== undefined && session.canvasId !== canvasId)) {
            return undefined;
          }
          const level = INTERVIEW_LEVELS.find((l) => l === meta.level);
          if (!level || (meta.mode !== "typed" && meta.mode !== "speak")) return undefined;
          const judge = await readJson(path.join(dir, `${session.sessionId}.judge.json`));
          // A hire call counts only if the feedback page can open the report behind it.
          let decision: (typeof HIRE_DECISIONS)[number] | undefined;
          try {
            if (judge) assertDisplayableFeedback(judge as unknown as JudgeReport, { sessionId: session.sessionId, level });
            decision = HIRE_DECISIONS.find((d) => d === judge?.decision);
          } catch {
            decision = undefined;
          }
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
        },
      );
      return found.filter((row): row is InterviewSummary => row !== undefined);
    },
  );

  const interviews = rows.flat().sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  return { interviews, unreadable };
}
