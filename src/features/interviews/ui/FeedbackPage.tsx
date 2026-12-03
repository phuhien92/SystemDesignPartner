import { ArrowLeft, GraduationCap, Loader2, Play } from "lucide-react";
import {
  HIRE_DECISIONS,
  HIRE_DECISION_LABELS,
  type FeedbackMoment,
} from "../../../entities/interview/model/types";
import type { JudgeReport, RecordingSession } from "../../../entities/recording/model/types";
import { Button } from "../../../shared/components/ui/button";
import { formatClock } from "../model/transcript";

export type FeedbackPageView = {
  status: "writing" | "ready" | "error" | "off" | "missing";
  session?: RecordingSession;
  report?: JudgeReport;
  error?: string;
};

type FeedbackPageProps = {
  view: FeedbackPageView;
  onBack: () => void;
  onTryAgain: () => void;
  onOpenReplay: (atMs: number) => void;
  /** Absent while the tutor panel is open; the panel has its own close. */
  onOpenTutor?: () => void;
};

function Moments({ moments, onOpenReplay }: { moments: FeedbackMoment[]; onOpenReplay?: (atMs: number) => void }) {
  if (moments.length === 0) return null;
  return (
    <ul className="time-chips" aria-label="Moments in the interview">
      {moments.map((m, i) => (
        <li key={i} className="time-chip">
          {onOpenReplay ? (
            <button type="button" className="time-chip-button" onClick={() => onOpenReplay(m.atMs)} aria-label={`Replay from ${formatClock(m.atMs)}${m.label ? `: ${m.label}` : ""}`}>
              <span className="time-chip-time">{formatClock(m.atMs)}</span>
              {m.label && <span className="time-chip-label">{m.label}</span>}
            </button>
          ) : (
            <>
              <span className="time-chip-time">{formatClock(m.atMs)}</span>
              {m.label && <span className="time-chip-label">{m.label}</span>}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function HireCall({ report }: { report: JudgeReport & { decision: NonNullable<JudgeReport["decision"]> } }) {
  const current = HIRE_DECISIONS.indexOf(report.decision);
  return (
    <section className="feedback-hire" aria-labelledby="hire-call-heading">
      <h2 id="hire-call-heading" className="feedback-hire-title">
        {HIRE_DECISION_LABELS[report.decision]}
        {report.level ? ` for ${report.level}` : ""}
      </h2>
      <p className="practice-meta">{report.confidence ? `${report.confidence[0].toUpperCase()}${report.confidence.slice(1)} confidence` : ""}</p>
      <ol className="hire-scale" aria-label="Hire call scale, from No hire to Hire">
        {HIRE_DECISIONS.map((d, i) => (
          <li key={d} className={i === current ? "is-current" : i < current ? "is-passed" : undefined} aria-current={i === current ? "step" : undefined}>
            <span className="hire-scale-step" aria-hidden="true" />
            {HIRE_DECISION_LABELS[d]}
          </li>
        ))}
      </ol>
      {report.summary && <p className="feedback-summary">{report.summary}</p>}
    </section>
  );
}

function Body({ report, session, onOpenReplay }: { report: JudgeReport; session?: RecordingSession; onOpenReplay?: (atMs: number) => void }) {
  const isNew = Boolean(report.decision);
  const outline = [
    isNew && report.takeaways && report.takeaways.length > 0 ? ["takeaways", "Main takeaways"] : undefined,
    isNew && report.doDifferently && report.doDifferently.length > 0 ? ["differently", "What to do differently"] : undefined,
    isNew && report.keepDoing && report.keepDoing.length > 0 ? ["keep", "What to keep doing"] : undefined,
    !isNew && report.improvements.length > 0 ? ["improvements", "Areas to improve"] : undefined,
    !isNew && report.strengths.length > 0 ? ["strengths", "Strengths"] : undefined,
    ["scores", "Dimension scores"],
  ].filter((x): x is string[] => Boolean(x));

  return (
    <div className="feedback-layout">
      <div className="feedback-main">
        {isNew && <HireCall report={report as JudgeReport & { decision: NonNullable<JudgeReport["decision"]> }} />}

        {isNew && report.takeaways && report.takeaways.length > 0 && (
          <section id="takeaways" className="feedback-section" aria-labelledby="takeaways-heading">
            <h2 id="takeaways-heading" className="practice-section-title">Main takeaways</h2>
            <ol className="feedback-list">
              {report.takeaways.map((t, i) => (
                <li key={i}>
                  <h3>{t.title}</h3>
                  <p>{t.detail}</p>
                  <Moments moments={t.moments} onOpenReplay={onOpenReplay} />
                </li>
              ))}
            </ol>
          </section>
        )}

        {isNew && report.doDifferently && report.doDifferently.length > 0 && (
          <section id="differently" className="feedback-section" aria-labelledby="differently-heading">
            <h2 id="differently-heading" className="practice-section-title">What to do differently</h2>
            <ol className="feedback-list">
              {report.doDifferently.map((c, i) => (
                <li key={i}>
                  <h3>{c.title}</h3>
                  <p>{c.whatHappened}</p>
                  {c.example && (
                    <blockquote className="feedback-example">
                      <span className="feedback-example-label">What to say or draw</span>
                      {c.example}
                    </blockquote>
                  )}
                  {c.drill && (
                    <p>
                      <strong>Practice:</strong> {c.drill}
                    </p>
                  )}
                  <Moments moments={c.moments} onOpenReplay={onOpenReplay} />
                </li>
              ))}
            </ol>
          </section>
        )}

        {isNew && report.keepDoing && report.keepDoing.length > 0 && (
          <section id="keep" className="feedback-section" aria-labelledby="keep-heading">
            <h2 id="keep-heading" className="practice-section-title">What to keep doing</h2>
            <ol className="feedback-list">
              {report.keepDoing.map((k, i) => (
                <li key={i}>
                  <h3>{k.title}</h3>
                  <p>{k.detail}</p>
                  <Moments moments={k.moments} onOpenReplay={onOpenReplay} />
                </li>
              ))}
            </ol>
          </section>
        )}

        {!isNew && report.improvements.length > 0 && (
          <section id="improvements" className="feedback-section" aria-labelledby="improvements-heading">
            <h2 id="improvements-heading" className="practice-section-title">Areas to improve</h2>
            <ul className="feedback-list">
              {report.improvements.map((text, i) => (
                <li key={i}><p>{text}</p></li>
              ))}
            </ul>
          </section>
        )}
        {!isNew && report.strengths.length > 0 && (
          <section id="strengths" className="feedback-section" aria-labelledby="strengths-heading">
            <h2 id="strengths-heading" className="practice-section-title">Strengths</h2>
            <ul className="feedback-list">
              {report.strengths.map((text, i) => (
                <li key={i}><p>{text}</p></li>
              ))}
            </ul>
          </section>
        )}

        <section id="scores" className="feedback-section" aria-labelledby="scores-heading">
          <h2 id="scores-heading" className="practice-section-title">Dimension scores</h2>
          <p className="practice-meta">Overall {report.overallScore} of 5</p>
          <ul className="score-list">
            {report.dimensions.map((d) => (
              <li key={d.name}>
                <div className="score-row">
                  <span>{d.name}</span>
                  <span className="score-bar" aria-hidden="true">
                    <span style={{ width: `${(Math.max(0, Math.min(5, d.score)) / 5) * 100}%` }} />
                  </span>
                  <span className="score-value">{d.score} / 5</span>
                </div>
                {d.observations.length > 0 && (
                  <details>
                    <summary>What the score is based on</summary>
                    <ul>
                      {d.observations.map((o, i) => (
                        <li key={i}>{o}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <nav className="feedback-outline" aria-label="Outline">
        <span className="feedback-outline-title">Outline</span>
        <ul>
          {outline.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} onClick={(e) => {
                e.preventDefault();
                document.getElementById(id)?.scrollIntoView({ block: "start" });
              }}>
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

export function FeedbackPage({ view, onBack, onTryAgain, onOpenReplay, onOpenTutor }: FeedbackPageProps) {
  const meta = view.session?.interview;
  const canReplay = view.session?.kind === "interview";
  return (
    <div className="practice-screen" role="region" aria-label="Interview feedback">
      <div className="practice-page">
        <div className="feedback-back">
          <Button type="button" variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden="true" /> Back to your practice
          </Button>
        </div>
        <header className="practice-header">
          <div>
            <h1 className="practice-title">{meta?.questionTitle ?? view.session?.canvasName ?? "Interview feedback"}</h1>
            {view.session && (
              <p className="practice-meta">
                {meta ? `${meta.level} · ${meta.mode === "speak" ? "Speak" : "Typed"} · ` : ""}
                {Math.max(1, Math.round(view.session.durationMs / 60000))} min ·{" "}
                {new Date(view.session.startedAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
              </p>
            )}
          </div>
          {(canReplay || onOpenTutor) && (
            <div className="practice-actions">
              {canReplay && (
                <Button type="button" variant="outline" size="sm" onClick={() => onOpenReplay(0)}>
                  <Play size={14} aria-hidden="true" /> Watch replay
                </Button>
              )}
              {onOpenTutor && (
                <Button type="button" variant="outline" size="sm" className="tutor-toggle" onClick={onOpenTutor}>
                  <GraduationCap size={14} aria-hidden="true" /> Tutor
                </Button>
              )}
            </div>
          )}
        </header>

        {view.status === "writing" && (
          <p className="practice-state" role="status">
            <Loader2 size={14} className="spin" aria-hidden="true" /> Writing your feedback. This takes a minute; your interview is already saved.
          </p>
        )}
        {view.status === "error" && (
          <div className="practice-state practice-state--error" role="alert">
            <span>{view.error}</span>
            <Button type="button" variant="outline" size="sm" onClick={onTryAgain}>
              Try again
            </Button>
          </div>
        )}
        {view.status === "off" && (
          <div className="practice-state" role="status">
            <span>Feedback is off. Turn on Judge in Settings, then write it from here.</span>
            <Button type="button" variant="outline" size="sm" onClick={onTryAgain}>
              Write feedback
            </Button>
          </div>
        )}
        {view.status === "missing" && (
          <div className="practice-state" role="status">
            <span>No feedback was written for this interview.</span>
            <Button type="button" variant="outline" size="sm" onClick={onTryAgain}>
              Write feedback
            </Button>
          </div>
        )}
        {view.status === "ready" && view.report && <Body report={view.report} session={view.session} onOpenReplay={canReplay ? onOpenReplay : undefined} />}
      </div>
    </div>
  );
}
