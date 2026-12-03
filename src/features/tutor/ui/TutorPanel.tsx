import { useEffect, useRef, useState } from "react";
import { Check, ChevronUp, Copy, Link2, Loader2, Maximize2, MessageCircleX, Minimize2, Minus, SendHorizontal, X } from "lucide-react";
import { Button } from "../../../shared/components/ui/button";
import { Input } from "../../../shared/components/ui/input";
import { Message, MessageActions, MessageBody, MessageMeta } from "../../../shared/components";
import { answerCopyText, readAnswer } from "../lib/answerLinks";
import { tutorMessageDetail } from "../lib/messageDetail";
import { minimizedTutorStatus } from "../model/tutorWindow";
import type { TutorThread } from "../model/types";

// target="_blank" hands the address to the main process, which opens web pages in the system browser and never in the
// app window (electron/externalLinks.ts).
function AnswerText({ text }: { text: string }) {
  const { parts, sources } = readAnswer(text);
  return (
    <>
      {parts.length > 0 && (
        <>
          {parts.map((part, i) =>
            typeof part === "string" ? (
              part
            ) : (
              <a key={i} href={part.url} target="_blank" rel="noreferrer" title={part.url}>
                {part.title}
              </a>
            ),
          )}
        </>
      )}
      {sources.length > 0 && (
        <ul className="tutor-sources" aria-label="Sources">
          {sources.map((source) => (
            <li key={source.url}>
              <a className="tutor-source" href={source.url} target="_blank" rel="noreferrer" title={source.url}>
                <Link2 size={12} aria-hidden="true" />
                {source.title}
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function CopyAnswerButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answerCopyText(text));
      setState("copied");
    } catch {
      setState("failed");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  };

  const label = state === "copied" ? "Copied" : state === "failed" ? "Could not copy" : "Copy answer";
  return (
    <Button type="button" variant="ghost" size="sm" className="tutor-copy" onClick={copy}>
      {state === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {label}
    </Button>
  );
}

type TutorPanelProps = {
  thread: TutorThread;
  expanded: boolean;
  /** Folded into a bar on the window's bottom edge; the conversation and the draft stay mounted, hidden. */
  minimized: boolean;
  /** Why the tutor cannot answer yet, naming the fix; undefined when it can. */
  blockedReason?: string;
  onOpenSettings: () => void;
  onAsk: (text: string) => void;
  onRetry: () => void;
  onClear: () => void;
  onToggleExpanded: () => void;
  onMinimize: () => void;
  onRestore: () => void;
  onClose: () => void;
};

export function TutorPanel({
  thread,
  expanded,
  minimized,
  blockedReason,
  onOpenSettings,
  onAsk,
  onRetry,
  onClear,
  onToggleExpanded,
  onMinimize,
  onRestore,
  onClose,
}: TutorPanelProps) {
  const [draft, setDraft] = useState("");
  const [messagesWhenMinimized, setMessagesWhenMinimized] = useState(thread.messages.length);
  const panelRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const thinking = thread.status === "thinking";
  const canSend = draft.trim() !== "" && !thinking && !blockedReason;
  const barStatus = minimized ? minimizedTutorStatus(thread, messagesWhenMinimized) : undefined;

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

  // The pressed button goes away with the state it changed, so focus moves to the control that took its place.
  const minimize = () => {
    setMessagesWhenMinimized(thread.messages.length);
    onMinimize();
    requestAnimationFrame(() => panelRef.current?.querySelector<HTMLButtonElement>(".tutor-restore")?.focus());
  };

  const restore = () => {
    const hadNews = barStatus !== undefined;
    onRestore();
    requestAnimationFrame(() => {
      // Whatever the bar reported happened at the end of the conversation while it was hidden, where it could not
      // scroll itself into view.
      if (hadNews) endRef.current?.scrollIntoView({ block: "end" });
      (inputRef.current?.disabled ? panelRef.current?.querySelector<HTMLButtonElement>(".tutor-minimize") : inputRef.current)?.focus();
    });
  };

  const panelClass = minimized ? " is-minimized" : expanded ? " is-expanded" : "";

  return (
    <aside ref={panelRef} className={`tutor-panel${panelClass}`} aria-label="Your personal tutor">
      <header
        className="tutor-header"
        onClick={
          minimized
            ? (e) => {
                // A click anywhere on the bar restores, except on the bar's own buttons.
                if (!(e.target as Element).closest("button")) restore();
              }
            : undefined
        }
      >
        <div className="tutor-heading">
          <h2 className="tutor-title">Your personal tutor</h2>
          {minimized && (
            <span className="tutor-bar-status" role="status">
              {thinking && <Loader2 size={12} className="spin" aria-hidden="true" />}
              {barStatus}
            </span>
          )}
        </div>
        <div className="tutor-header-actions">
          {minimized ? (
            <Button type="button" variant="ghost" size="icon" className="tutor-restore" onClick={restore} aria-label="Restore tutor" title="Restore tutor">
              <ChevronUp size={16} aria-hidden="true" />
            </Button>
          ) : (
            <>
              {thread.messages.length > 0 && (
                <Button type="button" variant="ghost" size="icon" onClick={onClear} disabled={thinking} aria-label="Clear conversation" title="Clear conversation">
                  <MessageCircleX size={16} aria-hidden="true" />
                </Button>
              )}
              <Button type="button" variant="ghost" size="icon" className="tutor-minimize" onClick={minimize} aria-label="Minimize tutor" title="Minimize tutor">
                <Minus size={16} aria-hidden="true" />
              </Button>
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
            </>
          )}
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close tutor" title="Close tutor">
            <X size={16} aria-hidden="true" />
          </Button>
        </div>
      </header>

      <div className="tutor-messages" role="log" aria-label="Conversation with your tutor" hidden={minimized}>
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
          <Message key={i} from={m.role}>
            <MessageMeta who={m.role === "user" ? "You" : "Tutor"} detail={tutorMessageDetail(m.atMs)} />
            <MessageBody>{m.role === "assistant" ? <AnswerText text={m.text} /> : m.text}</MessageBody>
            {m.role === "assistant" && (
              <MessageActions>
                <CopyAnswerButton text={m.text} />
              </MessageActions>
            )}
          </Message>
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
        <div className="tutor-blocked" role="status" hidden={minimized}>
          <p>{blockedReason}</p>
          <Button type="button" variant="outline" size="sm" onClick={onOpenSettings}>
            Open Settings
          </Button>
        </div>
      )}
      <form
        className="tutor-composer"
        hidden={minimized}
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
