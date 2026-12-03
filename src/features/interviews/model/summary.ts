import { HIRE_DECISIONS, type HireDecision, type InterviewSummary } from "../../../entities/interview/model/types";

export type DashboardStats = {
  count: number;
  minutes: number;
  decisions: Record<HireDecision, number>;
};

export function summarizeInterviews(interviews: readonly InterviewSummary[]): DashboardStats {
  const decisions = Object.fromEntries(HIRE_DECISIONS.map((d) => [d, 0])) as Record<HireDecision, number>;
  let durationMs = 0;
  for (const interview of interviews) {
    durationMs += interview.durationMs;
    if (interview.decision) decisions[interview.decision] += 1;
  }
  return { count: interviews.length, minutes: Math.round(durationMs / 60000), decisions };
}
