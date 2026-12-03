import type { ChatMessage } from "../../../shared/lib/ai/chatCompletion";
import type { JudgeReport, RecordingSession } from "../../../entities/recording";
import { HIRE_DECISION_LABELS, type FeedbackMoment } from "../../../entities/interview/model/types";
import { buildInterviewRecord } from "../../judge/api/buildJudgePrompt";
import { formatClock } from "../../interviews/model/transcript";
import type { TutorMessage } from "../model/types";

const INSTRUCTIONS = `You are a personal tutor for someone practising system design interviews. They have finished the practice interview below and are now reading its feedback and watching its replay. Answer their questions about this interview: what happened, why the feedback says what it says, what a moment in the replay shows, and how to do better next time. When they ask about a system design idea, explain it in plain words with a small example.

- Ground what you say about the interview in the record and the feedback below, and give times as m:ss on the session clock. If the record does not show something, say so; never invent what was said or drawn.
- If you think the feedback is wrong about something, say so and point to the moment in the record.
- When you point to an article, put each link on its own line at the end of the answer, written as [Title](https://address); the app shows these lines as links under your answer. Link only pages you know exist; never invent a link, article or source.
- Keep answers short: a few sentences or a short list. Write plain text, without Markdown headings, tables or bold.`;

function moments(list: readonly FeedbackMoment[]): string {
  return list.length > 0 ? `\n   Moments: ${list.map((m) => `${formatClock(m.atMs)} ${m.label}`.trim()).join("; ")}` : "";
}

/** The feedback as the page shows it, in plain text. Reports from before interviews had no hire call and list strengths and improvements. */
export function feedbackToText(report: JudgeReport): string {
  const lines: string[] = [];
  if (report.decision) {
    const confidence = report.confidence ? ` (${report.confidence} confidence)` : "";
    lines.push(`Hire call: ${HIRE_DECISION_LABELS[report.decision]}${report.level ? ` for ${report.level}` : ""}${confidence}`);
  }
  if (report.summary) lines.push(`Summary: ${report.summary}`);
  lines.push(`Overall score: ${report.overallScore} of 5`);

  if (report.takeaways?.length) {
    lines.push("", "Main takeaways:");
    report.takeaways.forEach((t, i) => lines.push(`${i + 1}. ${t.title}: ${t.detail}${moments(t.moments)}`));
  }
  if (report.doDifferently?.length) {
    lines.push("", "What to do differently:");
    report.doDifferently.forEach((c, i) => {
      lines.push(`${i + 1}. ${c.title}: ${c.whatHappened}`);
      if (c.example) lines.push(`   What to say or draw: ${c.example}`);
      if (c.drill) lines.push(`   Practice: ${c.drill}`);
      const m = moments(c.moments);
      if (m) lines.push(m.slice(1));
    });
  }
  if (report.keepDoing?.length) {
    lines.push("", "What to keep doing:");
    report.keepDoing.forEach((k, i) => lines.push(`${i + 1}. ${k.title}: ${k.detail}${moments(k.moments)}`));
  }
  if (!report.decision) {
    if (report.improvements.length) lines.push("", "Areas to improve:", ...report.improvements.map((t) => `- ${t}`));
    if (report.strengths.length) lines.push("", "Strengths:", ...report.strengths.map((t) => `- ${t}`));
  }
  lines.push("", "Dimension scores:");
  for (const d of report.dimensions) {
    lines.push(`- ${d.name}: ${d.score} of 5. ${d.observations.join(" ")}`);
  }
  return lines.join("\n");
}

/**
 * The tutor's whole request: instructions, the interview record and its feedback, then the conversation. A question
 * asked from the replay says where the replay stood, so "what am I doing here" has an answer.
 */
export function buildTutorMessages(
  session: RecordingSession,
  report: JudgeReport | undefined,
  history: readonly TutorMessage[],
): ChatMessage[] {
  const feedback = report ? feedbackToText(report) : "No feedback has been written for this interview yet.";
  const system = `${INSTRUCTIONS}\n\n# The interview record\n\n${buildInterviewRecord(session)}\n\n# The feedback\n\n${feedback}`;
  return [
    { role: "system", content: system },
    ...history.map((m): ChatMessage => ({
      role: m.role,
      content:
        m.role === "user" && m.atMs !== undefined
          ? `(Asked while watching the replay at ${formatClock(m.atMs)}.)\n${m.text}`
          : m.text,
    })),
  ];
}
