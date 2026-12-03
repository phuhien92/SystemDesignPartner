import { chatCompletion, TIMEOUT_ERROR_PREFIX, type ChatMessage } from "../../../shared/lib/ai/chatCompletion";
import type { RecordingSession } from "../../../entities/recording";
import type { JudgeStatus } from "../../../entities/recording";
import { buildJudgePrompt, buildWriteupPrompt, candidateEvidence } from "../api/buildJudgePrompt";
import type { JudgeReport } from "../model/types";
import { checklistReport } from "../../interviews/model/feedback";
import { parseRunAnswer, scoreChecklist, type CheckAnswer } from "../../interviews/model/checklist";

export type Chat = (apiKey: string, model: string, messages: ChatMessage[], options: { temperature: number; timeoutMs?: number }) => Promise<string>;

// Three independent checklist runs on the same model; a check passes on two of three (checklist.ts). Temperature 0
// keeps each run as repeatable as the model allows; the vote absorbs the rest.
const RUNS = 3;

// A long interview sends a long transcript and asks for 40 checks; the 2-minute chat limit cut every run off (SYST-83).
// Scoring is one wait per call, so the worst case is this plus the write-up's.
const SCORING_WAIT_MS = 6 * 60_000;

function extractJson(text: string): string {
  const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (fenceMatch) return fenceMatch[1].trim();
  return text.trim();
}

function listRuns(runs: number[]): string {
  return runs.length < 2 ? String(runs[0]) : `${runs.slice(0, -1).join(", ")} and ${runs[runs.length - 1]}`;
}

function validateReport(raw: Record<string, unknown>): raw is Omit<JudgeReport, "sessionId" | "model" | "judgedAt"> {
  return (
    Array.isArray(raw.dimensions) &&
    typeof raw.overallScore === "number"
  );
}

export async function runJudge(
  apiKey: string,
  model: string,
  session: RecordingSession,
  onStatusChange: (status: JudgeStatus) => void,
  chat: Chat = chatCompletion,
): Promise<JudgeReport> {
  const { sessionId } = session;
  onStatusChange({ state: "running", sessionId });

  try {
    const judgedAt = new Date().toISOString();
    let report: JudgeReport;
    if (session.interview) {
      const messages = buildJudgePrompt(session);
      const evidence = candidateEvidence(session);
      // A run that fails or answers badly is an empty chair: the vote goes on without it, but needs two to count.
      const settled = await Promise.allSettled(
        Array.from({ length: RUNS }, async () =>
          parseRunAnswer(JSON.parse(extractJson(await chat(apiKey, model, messages, { temperature: 0, timeoutMs: SCORING_WAIT_MS }))), evidence),
        ),
      );
      const answers = settled.flatMap((r): CheckAnswer[][] => (r.status === "fulfilled" ? [r.value] : []));
      if (answers.length < 2) {
        const first = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
        const timedOut = settled.flatMap((r, i) => (r.status === "rejected" && r.reason instanceof Error && r.reason.message.startsWith(TIMEOUT_ERROR_PREFIX) ? [i + 1] : []));
        const why =
          timedOut.length > 0
            ? `${timedOut.length === 1 ? "run" : "runs"} ${listRuns(timedOut)} timed out after ${SCORING_WAIT_MS / 60_000} minutes`
            : first?.reason instanceof Error ? first.reason.message : String(first?.reason);
        throw new Error(`Only ${answers.length} of ${RUNS} scoring runs gave a usable answer, and two are needed: ${why}`);
      }
      const scored = scoreChecklist(session.interview.level, answers, RUNS);
      const writeup = JSON.parse(extractJson(await chat(apiKey, model, buildWriteupPrompt(session, scored), { temperature: 0.3, timeoutMs: SCORING_WAIT_MS })));
      report = checklistReport(scored, writeup, { sessionId, model, judgedAt, level: session.interview.level });
    } else {
      const response = await chat(apiKey, model, buildJudgePrompt(session), { temperature: 0.3 });
      const parsed = JSON.parse(extractJson(response)) as Record<string, unknown>;
      if (!validateReport(parsed)) {
        throw new Error("Invalid judge response: missing required fields (dimensions, overallScore)");
      }
      report = {
        sessionId,
        model,
        judgedAt,
        dimensions: parsed.dimensions,
        overallScore: parsed.overallScore,
        strengths: parsed.strengths as string[],
        improvements: parsed.improvements as string[],
      };
    }

    onStatusChange({ state: "done", sessionId, report });
    return report;
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    onStatusChange({ state: "error", sessionId, error });
    throw err;
  }
}
