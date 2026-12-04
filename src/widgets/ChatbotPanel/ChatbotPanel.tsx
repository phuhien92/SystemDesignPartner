import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { Chat, type ChatHandle, type ChatMessage } from "@keen/design-system/react";
import { Loader2, Mic, Square, X } from "lucide-react";
import type { ChatbotMessage, ChatbotState } from "../../entities/chatbot";
import { Button } from "../../shared/components/ui/button";
import { GlassFace } from "../../shared/components";
import type { LiveInterviewApi } from "../../processes/chatbot/useLiveInterview";
import type { DictationSink } from "../../processes/chatbot/useChatbotProcess";
import { describeChatError } from "../../features/chatbot/lib/describeChatError";
import { createInterviewerAdapter, type AskTurn } from "./interviewerAdapter";
import { orbState } from "../../shared/lib/orb/orbState";
import { OrbSquares } from "./OrbSquares";
import { SpeakOverlay } from "./SpeakOverlay";

type ChatbotPanelProps = {
  state: ChatbotState;
  /** Runs one turn for Chat: resolves with the reply, rejects with the failure, and returns "" when Stop or a new practice dropped it. */
  onAsk: AskTurn;
  onDictationSink: (sink: DictationSink | undefined) => void;
  onStartListening: () => void;
  onStopListening: () => void;
  onToggle: () => void;
  liveInterview: LiveInterviewApi;
  usingChatgptPlan: boolean;
  onManageUsage: () => void;
  canvasEditedAtRef: MutableRefObject<number>;
  // A saved interview chose its mode at Start; each new nonce switches the panel to that mode.
  modeRequest?: { mode: "typed" | "speak"; nonce: number };
  savesCaptions?: boolean;
  /** False while the editor is hidden behind the dashboard or feedback page. */
  consentAllowed?: boolean;
  // The practice is ending: typing and dictation are off until it is saved, and a draft stays in the box.
  closing?: boolean;
};

const LABELS = {
  title: "Interviewer chat",
  conversation: "Conversation with the interviewer",
  input: "Type a question",
  placeholder: "Type a question...",
  send: "Send",
  retry: "Try again",
  userName: "You",
  assistantName: "Interviewer",
};

const describeError = (error: unknown) => ({ title: describeChatError(error) });

// Only a dictated message carries a detail; Chat sends a typed one without.
const toChatMessages = (messages: readonly ChatbotMessage[]): ChatMessage[] =>
  messages.map((m, i) => ({
    id: `interview-${i}`,
    role: m.role,
    content: m.text,
    ...(m.role === "assistant" ? { status: "complete" as const } : {}),
    ...(m.role === "user" && m.source === "voice" ? { detail: "voice" } : {}),
  }));

type TypedChatProps = {
  state: ChatbotState;
  header: ReactNode;
  onAsk: ChatbotPanelProps["onAsk"];
  onDictationSink: ChatbotPanelProps["onDictationSink"];
  onStartListening: () => void;
  onStopListening: () => void;
  usingChatgptPlan: boolean;
  onManageUsage: () => void;
  closing?: boolean;
};

// Keen's chat holds the conversation once it is mounted, so the panel keeps it mounted (hidden while the chat is closed
// or in Speak): Chat cancels its request when it unmounts, and a reply still on its way must reach the conversation.
// It starts over from the log only when the log is replaced from outside (a practice begins, a draft is restored).
function TypedChat({
  state,
  header,
  onAsk,
  onDictationSink,
  onStartListening,
  onStopListening,
  usingChatgptPlan,
  onManageUsage,
  closing,
}: TypedChatProps) {
  const [initialMessages] = useState(() => toChatMessages(state.messages));
  const handleRef = useRef<ChatHandle>(null);
  const askRef = useRef(onAsk);
  askRef.current = onAsk;
  const [adapter] = useState(() => createInterviewerAdapter(() => askRef.current));

  useEffect(() => {
    onDictationSink({
      send: (text) => handleRef.current?.send(text, "voice") ?? false,
      show: (text) => handleRef.current?.append({ role: "user", content: text, detail: "voice" }),
    });
    return () => onDictationSink(undefined);
  }, [onDictationSink]);

  // A long dictation scrolls inside its own box and follows the newest words, so the mic stays on screen.
  const liveTextRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = liveTextRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [state.voiceTranscript]);

  const dictating = (state.isListening || state.isTranscribing) && !!state.voiceTranscript;
  const needsNotice = dictating || !!state.error || state.errorKind === "usage-limit" || usingChatgptPlan;
  const notice = needsNotice ? (
    <>
      {dictating && (
        <div className="chatbot-voice-live">
          <span className="chatbot-voice-live-who">
            You · voice
            {state.isListening && (
              <span className="chatbot-voice-dots">
                <span />
                <span />
                <span />
              </span>
            )}
          </span>
          <span className="chatbot-voice-live-text" ref={liveTextRef}>
            {state.voiceTranscript}
          </span>
        </div>
      )}
      {state.error && (
        <div className="chatbot-error" role="alert">
          <span>{state.error}</span>
        </div>
      )}
      {state.errorKind === "usage-limit" && (
        <div className="chatbot-error">
          <Button type="button" size="sm" className="chatbot-manage-usage-primary" onClick={onManageUsage}>
            Manage usage
          </Button>
        </div>
      )}
      {usingChatgptPlan && (
        <div className="chatbot-plan-note">
          <span>Using ChatGPT plan</span>
          <button type="button" className="chatbot-plan-link" onClick={onManageUsage}>
            Manage usage
          </button>
        </div>
      )}
    </>
  ) : undefined;

  const mic = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={`chatbot-mic-button ${state.isListening ? "chatbot-mic-button--listening" : ""} ${state.isTranscribing ? "chatbot-mic-button--transcribing" : ""}`}
      aria-label={state.isListening ? "Stop listening" : state.isTranscribing ? "Transcribing..." : "Start voice input"}
      onClick={state.isListening ? onStopListening : onStartListening}
      disabled={state.isTranscribing || closing}
    >
      {state.isListening ? <Square size={14} /> : state.isTranscribing ? <Loader2 size={16} className="chatbot-spinner" /> : <Mic size={16} />}
    </Button>
  );

  return (
    <Chat
      ref={handleRef}
      adapter={adapter}
      initialMessages={initialMessages}
      labels={LABELS}
      describeError={describeError}
      showNames
      disabled={closing}
      header={header}
      empty={
        <div className="chatbot-empty-state">
          <GlassFace size={40} shape="tile" />
          <span>Ask clarifying questions about the design problem — just like a real interview.</span>
        </div>
      }
      notice={notice}
      leading={mic}
    />
  );
}

export function ChatbotPanel({
  state,
  onAsk,
  onDictationSink,
  onStartListening,
  onStopListening,
  onToggle,
  liveInterview,
  usingChatgptPlan,
  onManageUsage,
  canvasEditedAtRef,
  modeRequest,
  savesCaptions,
  consentAllowed,
  closing,
}: ChatbotPanelProps) {
  const { live } = liveInterview;
  const liveActive = live.status === "live" || live.status === "connecting";
  const [mode, setMode] = useState<"typed" | "speak">("typed");

  useEffect(() => {
    if (modeRequest) setMode(modeRequest.mode);
  }, [modeRequest]);

  // Leaving Speak ends the live session so nothing keeps listening or billing unseen.
  function chooseMode(next: "typed" | "speak") {
    if (next === "typed") {
      liveInterview.end();
      liveInterview.cancelConsent();
    }
    setMode(next);
  }

  const modeToggle = (
    <div className="chatbot-mode-toggle" role="group" aria-label="Interview mode">
      <Button type="button" size="sm" variant={mode === "typed" ? "secondary" : "ghost"} aria-pressed={mode === "typed"} onClick={() => chooseMode("typed")}>
        Typed
      </Button>
      <Button type="button" size="sm" variant={mode === "speak" ? "secondary" : "ghost"} aria-pressed={mode === "speak"} onClick={() => chooseMode("speak")}>
        Speak
      </Button>
    </div>
  );

  const header = (
    <>
      <div className="chatbot-header">
        <div className="chatbot-header-title">Interviewer Chat</div>
        {modeToggle}
        <div className="chatbot-header-actions">
          <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={onToggle}>
            <X size={15} />
          </Button>
        </div>
      </div>

      <div className="chatbot-question-bar">
        {state.interviewQuestion ? (
          <span className="chatbot-question-text">{state.interviewQuestion}</span>
        ) : (
          <span className="chatbot-question-empty">Generate a question to get started</span>
        )}
      </div>
    </>
  );

  const typedShown = state.isOpen && mode === "typed";
  // Keen's disabled holds sending but leaves its box editable; while the practice ends the draft must stay as it is.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = panelRef.current?.querySelector("textarea");
    if (box) box.readOnly = Boolean(closing);
  }, [closing, state.logVersion]);

  return (
    <>
      {!state.isOpen && (
        <button
          type="button"
          className="chatbot-fab"
          onClick={onToggle}
          aria-label={liveActive ? "Open interviewer chat, live interview running" : "Open interviewer chat"}
        >
          {/* While a spoken interview runs behind the closed chat, the squares turn with its state. */}
          <GlassFace size={44} shape="tile" squares={liveActive ? "none" : "static"} />
          {liveActive && <OrbSquares state={orbState({ ...live, awaitingReply: live.awaitingReplySince !== null })} />}
          {liveActive && <span className="chatbot-fab-live" role="status">Live</span>}
          {state.messages.length > 0 && (
            <span className="chatbot-fab-badge">{state.messages.length}</span>
          )}
        </button>
      )}

      {state.isOpen && mode === "speak" && (
        <>
          <div className="chatbot-speak-switch">
            {modeToggle}
            <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={onToggle}>
              <X size={15} />
            </Button>
          </div>
          <SpeakOverlay
            liveInterview={liveInterview}
            question={state.interviewQuestionFull || state.interviewQuestion}
            savesCaptions={savesCaptions}
            consentAllowed={consentAllowed}
            canvasEditedAtRef={canvasEditedAtRef}
          />
        </>
      )}

      <div ref={panelRef} className="chatbot-panel" role="dialog" aria-label="Interviewer chat" hidden={!typedShown}>
        <TypedChat
          key={state.logVersion ?? 0}
          state={state}
          header={header}
          onAsk={onAsk}
          onDictationSink={onDictationSink}
          onStartListening={onStartListening}
          onStopListening={onStopListening}
          usingChatgptPlan={usingChatgptPlan}
          onManageUsage={onManageUsage}
          closing={closing}
        />
      </div>
    </>
  );
}
