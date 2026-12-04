import { FormEvent, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { INTERVIEW_LEVELS, type InterviewLevel, type InterviewMode } from "../../../entities/interview/model/types";
import { openQuestionBox, type QuestionBox } from "../model/defaultQuestion";
import { ErrorBanner } from "../../../shared/components/ErrorBanner";
import { Button } from "../../../shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../shared/components/ui/dialog";

type StartPracticeDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Why a practice cannot start right now, if it cannot. */
  blockedReason?: string;
  /** Why Speak cannot be chosen, if it cannot. */
  speakBlockedReason?: string;
  canGenerate: boolean;
  defaultQuestion?: { readonly title: string; readonly full: string };
  /** The same domains the Generate Question dialog offers. */
  domains: readonly string[];
  starting: boolean;
  onGenerate: (domain: string | null, context: string) => Promise<{ title: string; full: string }>;
  onStart: (request: { question: string; title: string; level: InterviewLevel; mode: InterviewMode }) => void;
};

/** A pasted question has no generated title, so its first sentence names the interview and its canvas. */
export function titleFromQuestion(question: string): string {
  const firstSentence = question.trim().split(/(?<=[.?!])\s/)[0] ?? "";
  const words = firstSentence.replace(/\s+/g, " ").split(" ");
  const short = words.length > 8 ? `${words.slice(0, 8).join(" ")}…` : firstSentence;
  return short.replace(/[.?!]+$/, "") || "Practice interview";
}

export function StartPracticeDialog({
  open,
  onOpenChange,
  blockedReason,
  speakBlockedReason,
  canGenerate,
  defaultQuestion,
  domains,
  starting,
  onGenerate,
  onStart,
}: StartPracticeDialogProps) {
  const [domain, setDomain] = useState("random");
  const [hint, setHint] = useState("");
  const [box, setBox] = useState<QuestionBox>({ question: "", showingSample: false });
  const { question, generatedTitle, showingSample } = box;
  const editedSinceOpen = useRef(false);
  const [level, setLevel] = useState<InterviewLevel>("Mid-level");
  const [mode, setMode] = useState<InterviewMode>("typed");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string>();

  // Clearing the box while open disables Start instead of refilling at once; reopening resets editedSinceOpen.
  useEffect(() => {
    if (!open) {
      editedSinceOpen.current = false;
      return;
    }
    if (!editedSinceOpen.current) {
      setBox((current) => openQuestionBox(current, defaultQuestion));
    }
  }, [open, defaultQuestion]);

  async function handleGenerate() {
    setGenerating(true);
    setError(undefined);
    try {
      const { title, full } = await onGenerate(domain === "random" ? null : domain, hint.trim());
      editedSinceOpen.current = true;
      setBox({ question: full, generatedTitle: title, showingSample: false });
    } catch (e) {
      setError(`The question could not be generated: ${e instanceof Error ? e.message : "unknown error"}. Try again, or paste your own.`);
    } finally {
      setGenerating(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || blockedReason || (mode === "speak" && speakBlockedReason)) return;
    onStart({ question: trimmed, title: generatedTitle ?? titleFromQuestion(trimmed), level, mode });
  }

  const busy = starting || generating;
  const cannotStart = !question.trim() || Boolean(blockedReason) || (mode === "speak" && Boolean(speakBlockedReason));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="practice-dialog" onEscapeKeyDown={busy ? (e) => e.preventDefault() : undefined}>
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Start a practice</DialogTitle>
            <DialogDescription>
              Pick a question and a level. The interview is saved from Start to End, and feedback is written when you end it.
            </DialogDescription>
            {error && <ErrorBanner message={error} />}
            {blockedReason && <ErrorBanner message={blockedReason} />}
          </DialogHeader>

          <label className="field-label">
            Question
            <textarea
              className="ui-textarea"
              rows={4}
              placeholder="Paste a question, or generate one"
              aria-describedby={showingSample ? "practice-sample-note" : undefined}
              value={question}
              onChange={(e) => {
                editedSinceOpen.current = true;
                setBox({ question: e.target.value, generatedTitle: undefined, showingSample: false });
              }}
            />
          </label>
          {showingSample && (
            <p id="practice-sample-note" className="practice-sample-note practice-muted">
              A sample question to try. Replace it with your own, or generate one.
            </p>
          )}
          <label className="field-label">
            Domain for a generated question
            <select className="ui-select" value={domain} onChange={(e) => setDomain(e.target.value)} disabled={!canGenerate}>
              <option value="random">Random</option>
              {domains.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label className="field-label">
            Hint for a generated question
            <textarea
              className="ui-textarea"
              rows={2}
              placeholder="e.g. Focus on scalability, include real-time features..."
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              disabled={!canGenerate}
            />
          </label>
          <div className="practice-dialog-row">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleGenerate()}
              disabled={busy || !canGenerate}
              title={canGenerate ? undefined : "Add an OpenRouter API key and turn on question generation in Settings"}
            >
              {generating ? (
                <>
                  <Loader2 size={14} className="spin" /> Generating…
                </>
              ) : (
                "Generate a question"
              )}
            </Button>
            {!canGenerate && <span className="practice-muted">Generating needs an OpenRouter key in Settings.</span>}
          </div>

          <label className="field-label">
            Level
            <select className="ui-select" value={level} onChange={(e) => setLevel(e.target.value as InterviewLevel)}>
              {INTERVIEW_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>

          <fieldset className="practice-fieldset">
            <legend>Interviewer</legend>
            <label className="practice-radio">
              <input type="radio" name="practice-mode" checked={mode === "typed"} onChange={() => setMode("typed")} /> Typed
            </label>
            <label className="practice-radio">
              <input
                type="radio"
                name="practice-mode"
                checked={mode === "speak"}
                disabled={Boolean(speakBlockedReason)}
                onChange={() => setMode("speak")}
              />{" "}
              Speak
            </label>
            {speakBlockedReason && <span className="practice-muted">{speakBlockedReason}</span>}
            {mode === "speak" && !speakBlockedReason && (
              <span className="practice-muted">
                Speak saves captions of both sides with times and sends them to your Judge model for feedback. Your voice is not saved.
              </span>
            )}
          </fieldset>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || cannotStart}>
              {starting ? (
                <>
                  <Loader2 size={14} className="spin" /> Starting…
                </>
              ) : (
                "Start"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
