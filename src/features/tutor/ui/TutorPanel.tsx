import { useEffect, useRef, useState } from "react";
import { Loader2, Maximize2, MessageCircleX, Minimize2, SendHorizontal, X } from "lucide-react";
import { Button } from "../../../shared/components/ui/button";
import { Input } from "../../../shared/components/ui/input";
import { formatClock } from "../../interviews/model/transcript";
import type { TutorThread } from "../model/types";

type TutorPanelProps = {
  thread: TutorThread;
  expanded: boolean;
  /** Why the tutor cannot answer yet, naming the fix; undefined when it can. */
  blockedReason?: string;
  onOpenSettings: () => void;
  onAsk: (text: string) => void;
  onRetry: () => void;
  onClear: () => void;
  onToggleExpanded: () => void;
  onClose: () => void;
};

export function TutorPanel({
  thread,
  expanded,
  blockedReason,
  onOpenSettings,
  onAsk,
  onRetry,
  onClear,
  onToggleExpanded,
  onClose,
}: TutorPanelProps) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const thinking = thread.status === "thinking";
  const canSend = draft.trim() !== "" && !thinking && !blockedReason;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [thread.messages.length, thread.status]);

  const send = () => {
    if (!canSend) return;
    onAsk(draft.trim());
    setDraft("");
  };

  return (
    <aside className={`tutor-panel${expanded ? " is-expanded" : ""}`} aria-label="Your personal tutor">
      <header className="tutor-header">
        <h2 className="tutor-title">Your personal tutor</h2>
        <div className="tutor-header-actions">
          {thread.messages.length > 0 && (
            <Button type="button" variant="ghost" size="icon" onClick={onClear} disabled={thinking} aria-label="Clear conversation" title="Clear conversation">
              <MessageCircleX size={16} aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onToggleExpanded}
            aria-label={expanded ? "Shrink tutor" : "Expand tutor"}
            title={expanded ? "Shrink tutor" : "Expand tutor"}
          >
            {expanded ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
          </Button>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close tutor" title="Close tutor">
            <X size={16} aria-hidden="true" />
          </Button>
        </div>
      </header>

      <div className="tutor-messages" role="log" aria-label="Conversation with your tutor">
        <div className="tutor-greeting">
          <p className="tutor-greeting-title">Hi, I'm your personal tutor.</p>
          <p>I have read this interview's feedback, transcript and board. I can help with:</p>
          <ul>
            <li>Why the feedback says what it says</li>
            <li>What happened at a moment in the replay</li>
            <li>A system design idea, explained in plain words</li>
          </ul>
          <p>Ask a question in the box below.</p>
        </div>
        {thread.messages.map((m, i) => (
          <div key={i} className={`tutor-message tutor-message--${m.role}`}>
            <span className="tutor-message-who">
              {m.role === "user" ? "You" : "Tutor"}
              {m.atMs !== undefined && <span className="tutor-message-at"> · at {formatClock(m.atMs)} in the replay</span>}
            </span>
            <p className="tutor-message-text">{m.text}</p>
          </div>
        ))}
        {thinking && (
          <p className="tutor-status" role="status">
            <Loader2 size={14} className="spin" aria-hidden="true" /> Thinking
          </p>
        )}
        {thread.status === "error" && (
          <div className="tutor-error" role="alert">
            <p>The tutor could not answer. {thread.error}</p>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {blockedReason && (
        <div className="tutor-blocked" role="status">
          <p>{blockedReason}</p>
          <Button type="button" variant="outline" size="sm" onClick={onOpenSettings}>
            Open Settings
          </Button>
        </div>
      )}
      <form
        className="tutor-composer"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label htmlFor="tutor-question" className="sr-only">
          Ask your tutor
        </label>
        <Input
          id="tutor-question"
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Ask your tutor…"
          autoComplete="off"
          disabled={Boolean(blockedReason)}
        />
        <Button type="submit" size="icon" className="tutor-send" disabled={!canSend} aria-label="Send question" title="Send question">
          <SendHorizontal size={16} aria-hidden="true" />
        </Button>
      </form>
    </aside>
  );
}
