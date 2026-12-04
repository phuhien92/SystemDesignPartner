import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { Chat, type ChatHandle, type ChatMessage } from "@keen/design-system/react";
import { Check, ChevronUp, Copy, Link2, Loader2, Maximize2, MessageCircleX, Minimize2, Minus, X } from "lucide-react";
import { Button } from "../../../shared/components/ui/button";
import { answerCopyText, readAnswer } from "../lib/answerLinks";
import { tutorMessageDetail } from "../lib/messageDetail";
import { minimizedTutorStatus } from "../model/tutorWindow";
import type { TutorMessage, TutorThread } from "../model/types";
import type { TutorChat } from "../model/useTutor";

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

const LABELS = {
  title: "Tutor chat",
  conversation: "Conversation with your tutor",
  input: "Ask your tutor",
  placeholder: "Ask your tutor…",
  send: "Send question",
  retry: "Try again",
  userName: "You",
  assistantName: "Tutor",
};

const describeError = (error: unknown) => ({
  title: "The tutor could not answer.",
  detail: error instanceof Error ? error.message : String(error),
});

const toChatMessages = (messages: readonly TutorMessage[]): ChatMessage[] =>
  messages.map((m, i) => {
    const detail = tutorMessageDetail(m.atMs);
    return {
      id: `tutor-${i}`,
      role: m.role,
      content: m.text,
      ...(m.role === "assistant" ? { status: "complete" as const } : {}),
      ...(detail ? { detail } : {}),
    };
  });

type TutorPanelProps = {
  thread: TutorThread;
  chat: TutorChat;
  /** Where the replay stands now on the session clock; undefined outside the replay. */
  getMoment: () => number | undefined;
  expanded: boolean;
  /** Folded into a bar on the window's bottom edge; the conversation and the draft stay mounted, hidden. */
  minimized: boolean;
  /** Why the tutor cannot answer yet, naming the fix; undefined when it can. */
  blockedReason?: string;
  onOpenSettings: () => void;
  onClear: () => void;
  onToggleExpanded: () => void;
  onMinimize: () => void;
  onRestore: () => void;
  onClose: () => void;
};

export function TutorPanel({
  thread,
  chat,
  getMoment,
  expanded,
  minimized,
  blockedReason,
  onOpenSettings,
  onClear,
  onToggleExpanded,
  onMinimize,
  onRestore,
  onClose,
}: TutorPanelProps) {
  const [messagesWhenMinimized, setMessagesWhenMinimized] = useState(thread.messages.length);
  const [chatKey, setChatKey] = useState(0);
  // A question asked before this panel opened may still be waiting (the panel was closed, or another interview was on
  // screen) or have failed. Keen's chat did not run it, so the panel shows that and picks up its answer.
  const [carried, setCarried] = useState<"thinking" | "error" | undefined>(thread.status === "idle" ? undefined : thread.status);
  const [initialMessages] = useState(() => toChatMessages(thread.messages));
  const panelRef = useRef<HTMLElement>(null);
  const handleRef = useRef<ChatHandle>(null);
  const chatRef = useRef(chat);
  chatRef.current = chat;
  const token = useRef<symbol>();
  // Keen's chat holds text and a one-line detail; the replay moment a question was asked at rides in this list.
  const known = useRef<TutorMessage[]>([...thread.messages]);
  const moment = useRef<number>();
  const thinking = thread.status === "thinking";
  const barStatus = minimized ? minimizedTutorStatus(thread, messagesWhenMinimized) : undefined;

  useEffect(() => {
    const attached = chatRef.current.attach();
    token.current = attached.token;
    handleRef.current?.focus();
    return attached.detach;
  }, []);

  useEffect(() => {
    if (carried !== "thinking" || thread.status === "thinking") return;
    const last = thread.messages.at(-1);
    if (thread.status === "idle" && last?.role === "assistant") {
      handleRef.current?.append({ role: "assistant", content: last.text, status: "complete" });
    }
    setCarried(thread.status === "error" ? "error" : undefined);
  }, [carried, thread.status, thread.messages]);

  const reconcile = (list: readonly ChatMessage[]): TutorMessage[] => {
    const next = list.map((m, i): TutorMessage => {
      const kept = known.current[i];
      if (kept && kept.role === m.role && kept.text === m.content) return kept;
      const atMs = m.role === "user" ? moment.current : undefined;
      if (atMs !== undefined) moment.current = undefined;
      return { role: m.role, text: m.content, ...(atMs !== undefined ? { atMs } : {}) };
    });
    known.current = next;
    return next;
  };

  const adapter = {
    async *send(request: { messages: readonly ChatMessage[] }, signal: AbortSignal) {
      yield await chatRef.current.answer(reconcile(request.messages), signal, token.current as symbol);
    },
  };

  // Keen's box sends a typed question without a detail. In the replay a question carries the moment it was asked at,
  // so there the box's own send is taken over and made through the chat's handle with that detail.
  const sendFromReplay = (text: string): boolean => {
    const at = getMoment();
    if (at === undefined || text.trim() === "") return false;
    moment.current = Math.round(at);
    const sent = handleRef.current?.send(text.trim(), tutorMessageDetail(moment.current)) ?? false;
    if (sent) handleRef.current?.setDraft("");
    else moment.current = undefined;
    return true;
  };

  const onKeyDownCapture = (e: KeyboardEvent<HTMLElement>) => {
    const box = e.target;
    if (!(box instanceof HTMLTextAreaElement) || e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (sendFromReplay(box.value)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onSubmitCapture = (e: FormEvent<HTMLElement>) => {
    const box = (e.target as HTMLElement).querySelector("textarea");
    if (box && sendFromReplay(box.value)) {
      e.preventDefault();
      e.stopPropagation();
    }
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
      if (hadNews) {
        const log = panelRef.current?.querySelector(".keen-chat-log");
        if (log) log.scrollTop = log.scrollHeight;
      }
      if (blockedReason) panelRef.current?.querySelector<HTMLButtonElement>(".tutor-minimize")?.focus();
      else handleRef.current?.focus();
    });
  };

  // A new chat key starts Keen's chat over, empty, in place of the one that held the conversation.
  const clear = () => {
    onClear();
    known.current = [];
    setCarried(undefined);
    setChatKey((k) => k + 1);
  };

  const panelClass = minimized ? " is-minimized" : expanded ? " is-expanded" : "";

  const header = (
    <div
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
              <Button type="button" variant="ghost" size="icon" onClick={clear} disabled={thinking} aria-label="Clear conversation" title="Clear conversation">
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
    </div>
  );

  const greeting = (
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
  );

  const notice = blockedReason ? (
    <div className="tutor-blocked" role="status">
      <p>{blockedReason}</p>
      <Button type="button" variant="outline" size="sm" onClick={onOpenSettings}>
        Open Settings
      </Button>
    </div>
  ) : carried === "thinking" ? (
    <p className="tutor-status" role="status">
      <Loader2 size={14} className="spin" aria-hidden="true" /> Thinking
    </p>
  ) : carried === "error" ? (
    <p className="tutor-error" role="alert">
      The tutor could not answer. {thread.error}
    </p>
  ) : undefined;

  return (
    <aside
      ref={panelRef}
      className={`tutor-panel${panelClass}`}
      aria-label="Your personal tutor"
      onKeyDownCapture={onKeyDownCapture}
      onSubmitCapture={onSubmitCapture}
    >
      <Chat
        key={chatKey}
        ref={handleRef}
        adapter={adapter}
        initialMessages={initialMessages}
        onMessagesChange={(list) => {
          setCarried(undefined);
          chat.sync(reconcile(list));
        }}
        labels={LABELS}
        describeError={describeError}
        showNames
        disabled={Boolean(blockedReason) || carried === "thinking"}
        header={header}
        empty={greeting}
        notice={notice}
        content={(m) => (m.role === "assistant" ? <AnswerText text={m.content} /> : m.content)}
        actions={(m) => <CopyAnswerButton text={m.content} />}
      />
    </aside>
  );
}
