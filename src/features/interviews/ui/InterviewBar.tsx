import { Button } from "../../../shared/components/ui/button";
import { formatDuration } from "../../../shared/utils/utils";
import type { InterviewMeta } from "../../../entities/interview/model/types";

type InterviewBarProps = {
  meta: InterviewMeta;
  durationMs: number;
  isPaused: boolean;
  ending: boolean;
  onEnd: () => void;
  onPause: () => void;
  onResume: () => void;
};

export function InterviewBar({ meta, durationMs, isPaused, ending, onEnd, onPause, onResume }: InterviewBarProps) {
  return (
    <div className="interview-bar" role="region" aria-label="Interview in progress">
      <div className="interview-bar-info">
        <span className="interview-bar-title">{meta.questionTitle}</span>
        <span className="interview-bar-meta">
          {meta.level} · {meta.mode === "speak" ? "Speak" : "Typed"}
        </span>
      </div>
      <span className="interview-bar-timer" aria-label="Interview time">
        {isPaused ? "Paused " : "Recording "}
        {formatDuration(durationMs)}
      </span>
      <Button type="button" variant="ghost" size="sm" onClick={isPaused ? onResume : onPause} disabled={ending}>
        {isPaused ? "Resume" : "Pause"}
      </Button>
      <Button type="button" size="sm" onClick={onEnd} disabled={ending}>
        {ending ? "Saving and writing feedback…" : "End interview"}
      </Button>
    </div>
  );
}
