import { Loader2 } from "lucide-react";
import { useState } from "react";
import {
  HIRE_DECISIONS,
  HIRE_DECISION_LABELS,
  type InterviewSummary,
} from "../../../entities/interview/model/types";
import { Button } from "../../../shared/components/ui/button";
import type { InterviewDraftSummary } from "../model/draft";
import { summarizeInterviews } from "../model/summary";
import { formatClock } from "../model/transcript";

type ListState = { status: "loading" } | { status: "ready"; unreadable: number } | { status: "error"; error: string };

type PracticeDashboardProps = {
  interviews: readonly InterviewSummary[];
  listState: ListState;
  /** Title of an interview that is still running, if any. */
  runningTitle?: string;
  /** Interviews that were running when the app closed. */
  drafts?: readonly InterviewDraftSummary[];
  draftsUnreadable?: number;
  /** Why Resume is unavailable right now, if it is. */
  resumeBlockedReason?: string;
  onResume?: (draft: InterviewDraftSummary) => void;
  onGetFeedback?: (draft: InterviewDraftSummary) => void;
  onDiscardDraft?: (draft: InterviewDraftSummary) => void;
  onStart: () => void;
  onReturnToInterview: () => void;
  onOpenFeedback: (row: InterviewSummary) => void;
  onOpenCanvases: () => void;
  onRetryLoad: () => void;
};

function minutesLabel(ms: number) {
  return `${Math.max(1, Math.round(ms / 60000))} min`;
}

function dateLabel(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function PracticeDashboard({
  interviews,
  listState,
  runningTitle,
  drafts = [],
  draftsUnreadable = 0,
  resumeBlockedReason,
  onResume,
  onGetFeedback,
  onDiscardDraft,
  onStart,
  onReturnToInterview,
  onOpenFeedback,
  onOpenCanvases,
  onRetryLoad,
}: PracticeDashboardProps) {
  const stats = summarizeInterviews(interviews);
  const mostCalls = Math.max(1, ...HIRE_DECISIONS.map((d) => stats.decisions[d]));
  // Discard asks twice: the draft is the only copy of an interview that was never ended.
  const [confirmingDiscard, setConfirmingDiscard] = useState<string>();

  return (
    <div className="practice-screen" role="region" aria-label="Practice dashboard">
      <div className="practice-page">
        <header className="practice-header">
          <div>
            <h1 className="practice-title">Your practice</h1>
            <p className="practice-meta">
              {stats.count} {stats.count === 1 ? "practice" : "practices"} completed · {stats.minutes} min practiced
            </p>
          </div>
          <div className="practice-actions">
            <Button type="button" variant="outline" onClick={onOpenCanvases}>
              Open canvases
            </Button>
            {runningTitle ? (
              <Button type="button" onClick={onReturnToInterview}>
                Return to “{runningTitle}”
              </Button>
            ) : (
              <Button type="button" onClick={onStart}>
                Start a practice
              </Button>
            )}
          </div>
        </header>

        {(drafts.length > 0 || draftsUnreadable > 0) && (
          <section className="practice-section" aria-labelledby="interrupted-heading">
            <h2 id="interrupted-heading" className="practice-section-title">Interrupted</h2>
            <ul className="practice-interrupted">
              {drafts.map((draft) => (
                <li key={draft.sessionId} className="practice-state">
                  <span>
                    <span className="practice-row-title">{draft.questionTitle}</span>
                    <span className="practice-row-date">
                      {draft.level} · {draft.mode === "speak" ? "Speak" : "Typed"} · stopped at {formatClock(draft.elapsedMs)} · saved {dateLabel(draft.savedAt)}
                    </span>
                  </span>
                  <span className="practice-actions">
                    {confirmingDiscard === draft.sessionId ? (
                      <>
                        <span className="practice-muted">Discard this interview for good?</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setConfirmingDiscard(undefined);
                            onDiscardDraft?.(draft);
                          }}
                        >
                          Discard
                          <span className="sr-only"> {draft.questionTitle}</span>
                        </Button>
                        <Button type="button" variant="outline" size="sm" onClick={() => setConfirmingDiscard(undefined)}>
                          Keep
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button type="button" variant="outline" size="sm" onClick={() => setConfirmingDiscard(draft.sessionId)}>
                          Discard
                          <span className="sr-only"> {draft.questionTitle}</span>
                        </Button>
                        <Button type="button" variant="outline" size="sm" disabled={resumeBlockedReason !== undefined} title={resumeBlockedReason} onClick={() => onGetFeedback?.(draft)}>
                          Get feedback
                          <span className="sr-only"> {draft.questionTitle}</span>
                        </Button>
                        <Button type="button" size="sm" disabled={resumeBlockedReason !== undefined} title={resumeBlockedReason} onClick={() => onResume?.(draft)}>
                          Resume
                          <span className="sr-only"> {draft.questionTitle}</span>
                        </Button>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {draftsUnreadable > 0 && (
              <p className="practice-state practice-state--error" role="alert">
                {draftsUnreadable} interrupted {draftsUnreadable === 1 ? "interview" : "interviews"} could not be read, so {draftsUnreadable === 1 ? "it is" : "they are"} not listed here. Your files are untouched.
              </p>
            )}
          </section>
        )}

        <section className="practice-section" aria-labelledby="hire-calls-heading">
          <h2 id="hire-calls-heading" className="practice-section-title">Your hire calls</h2>
          <ul className="hire-counts">
            {HIRE_DECISIONS.map((decision) => (
              <li key={decision} className="hire-count">
                <span className="hire-count-value">{stats.decisions[decision]}</span>
                <span className="hire-count-bar" aria-hidden="true">
                  <span style={{ width: `${(stats.decisions[decision] / mostCalls) * 100}%` }} />
                </span>
                <span className="hire-count-label">{HIRE_DECISION_LABELS[decision]}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="practice-section" aria-labelledby="sessions-heading">
          <h2 id="sessions-heading" className="practice-section-title">Interviews</h2>
          {listState.status === "loading" && (
            <p className="practice-state" role="status">
              <Loader2 size={14} className="spin" aria-hidden="true" /> Reading your saved interviews…
            </p>
          )}
          {listState.status === "error" && (
            <div className="practice-state practice-state--error" role="alert">
              <span>Your saved interviews could not be read: {listState.error} Your files are untouched.</span>
              <Button type="button" variant="outline" size="sm" onClick={onRetryLoad}>
                Try again
              </Button>
            </div>
          )}
          {listState.status === "ready" && listState.unreadable > 0 && (
            <p className="practice-state practice-state--error" role="alert">
              {listState.unreadable} saved {listState.unreadable === 1 ? "folder" : "folders"} could not be read, so some interviews may be missing here. Your files are untouched.
            </p>
          )}
          {listState.status === "ready" && interviews.length === 0 && (
            <div className="practice-empty">
              <p>No interviews yet. Start a practice: pick a question, a level and Typed or Speak, then end it to get feedback.</p>
              {!runningTitle && (
                <Button type="button" onClick={onStart}>
                  Start a practice
                </Button>
              )}
            </div>
          )}
          {listState.status === "ready" && interviews.length > 0 && (
            <table className="practice-table">
              <thead>
                <tr>
                  <th scope="col">Interview</th>
                  <th scope="col">Setup</th>
                  <th scope="col">Length</th>
                  <th scope="col">Hire call</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {interviews.map((row) => (
                  <tr key={row.sessionId}>
                    <td>
                      <span className="practice-row-title">{row.questionTitle}</span>
                      <span className="practice-row-date">{dateLabel(row.startedAt)}</span>
                    </td>
                    <td>
                      {row.level} · {row.mode === "speak" ? "Speak" : "Typed"}
                    </td>
                    <td>{minutesLabel(row.durationMs)}</td>
                    <td>{row.decision ? HIRE_DECISION_LABELS[row.decision] : <span className="practice-muted">No feedback yet</span>}</td>
                    <td className="practice-row-action">
                      <Button type="button" variant="outline" size="sm" onClick={() => onOpenFeedback(row)}>
                        View feedback
                        <span className="sr-only"> for {row.questionTitle}</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
