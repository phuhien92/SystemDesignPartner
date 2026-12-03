import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Loader2, Mic, SendHorizontal, Square, X, MessageCircleX } from "lucide-react";
import type { ChatbotMessage, ChatbotState } from "../../entities/chatbot";
import { Button } from "../../shared/components/ui/button";
import { Input } from "../../shared/components/ui/input";
import { ScrollArea } from "../../shared/components/ui/scroll-area";
import { GlassFace } from "../../shared/components";
import type { LiveInterviewApi } from "../../processes/chatbot/useLiveInterview";
import { SpeakOverlay } from "./SpeakOverlay";

type ChatbotPanelProps = {
  state: ChatbotState;
  onSend: (text: string) => void;
  onStartListening: () => void;
  onStopListening: () => void;
  onToggle: () => void;
  onClear: () => void;
  liveInterview: LiveInterviewApi;
  usingChatgptPlan: boolean;
  onManageUsage: () => void;
  canvasEditedAtRef: MutableRefObject<number>;
  // A saved interview chose its mode at Start; each new nonce switches the panel to that mode.
  modeRequest?: { mode: "typed" | "speak"; nonce: number };
  savesCaptions?: boolean;
  // The practice is ending: typing and dictation are off until it is saved, and a draft stays in the box.
  closing?: boolean;
};

function MessageBubble({ message }: { message: ChatbotMessage }) {
  const isUser = message.role === "user";
  return (
    <div
      className={`chatbot-message ${isUser ? "chatbot-message--user" : "chatbot-message--assistant"}`}
    >
      <span className="chatbot-message-label">{isUser ? "You" : "Interviewer"}</span>
      <span>{message.text}</span>
      {isUser && message.source && (
        <span className="chatbot-message-source-tag">
          {message.source === "voice" ? "voice" : "typed"}
        </span>
      )}
    </div>
  );
}

function TypingIndicator() {
  return (
    <div className="chatbot-message chatbot-message--assistant">
      <div className="chatbot-typing">
        <span className="chatbot-typing-dot chatbot-typing-dot--1" />
        <span className="chatbot-typing-dot chatbot-typing-dot--2" />
        <span className="chatbot-typing-dot chatbot-typing-dot--3" />
      </div>
    </div>
  );
}

export function ChatbotPanel({
  state,
  onSend,
  onStartListening,
  onStopListening,
  onToggle,
  onClear,
  liveInterview,
  usingChatgptPlan,
  onManageUsage,
  canvasEditedAtRef,
  modeRequest,
  savesCaptions,
  closing,
}: ChatbotPanelProps) {
  const { live } = liveInterview;
  const liveActive = live.status === "live" || live.status === "connecting";
  const [mode, setMode] = useState<"typed" | "speak">("typed");
  const [input, setInput] = useState("");
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (modeRequest) setMode(modeRequest.mode);
  }, [modeRequest]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [state.messages.length, state.isThinking]);

  // Leaving Speak ends the live session so nothing keeps listening or billing unseen.
  function chooseMode(next: "typed" | "speak") {
    if (next === "typed") {
      liveInterview.end();
      liveInterview.cancelConsent();
    }
    setMode(next);
  }

  function handleSend() {
    const trimmed = input.trim();
    if (!trimmed || closing) return;
    onSend(trimmed);
    setInput("");
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  if (!state.isOpen) {
    return (
      <button
        type="button"
        className="chatbot-fab"
        onClick={onToggle}
        aria-label={liveActive ? "Open interviewer chat, live interview running" : "Open interviewer chat"}
      >
        <GlassFace size={44} shape="tile" />
        {liveActive && <span className="chatbot-fab-live" role="status">Live</span>}
        {state.messages.length > 0 && (
          <span className="chatbot-fab-badge">{state.messages.length}</span>
        )}
      </button>
    );
  }

  const hasMessages = state.messages.length > 0 || state.isThinking || ((state.isListening || state.isTranscribing) && !!state.voiceTranscript);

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

  if (mode === "speak") {
    return (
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
          canvasEditedAtRef={canvasEditedAtRef}
        />
      </>
    );
  }

  return (
    <div className="chatbot-panel" role="dialog" aria-label="Interviewer chat">
      <div className="chatbot-header">
        <div className="chatbot-header-title">Interviewer Chat</div>
        {modeToggle}
        <div className="chatbot-header-actions">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Clear chat"
            onClick={onClear}
            disabled={state.messages.length === 0 || state.isThinking}
          >
            <MessageCircleX size={15} />
          </Button>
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

      <ScrollArea className="chatbot-messages">
        {!hasMessages && (
          <div className="chatbot-empty-state">
            <GlassFace size={40} shape="tile" />
            <span>Ask clarifying questions about the design problem — just like a real interview.</span>
          </div>
        )}
        {state.messages.map((msg, i) => (
          <MessageBubble key={`${msg.timestamp}-${i}`} message={msg} />
        ))}
        {(state.isListening || state.isTranscribing) && state.voiceTranscript && (
          <div className="chatbot-message chatbot-message--user chatbot-message--live">
            <span className="chatbot-message-label">
              You
              {state.isListening && (
                <span className="chatbot-voice-dots">
                  <span /><span /><span />
                </span>
              )}
            </span>
            <span>{state.voiceTranscript}</span>
          </div>
        )}
        {state.isThinking && <TypingIndicator />}
        <div ref={scrollEndRef} />
      </ScrollArea>

      {state.error && (
        <div className="chatbot-error" role="alert">
          <span>{state.error}</span>
          {state.errorKind === "usage-limit" && (
            <Button type="button" size="sm" className="chatbot-manage-usage-primary" onClick={onManageUsage}>
              Manage usage
            </Button>
          )}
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

      <div className="chatbot-input-row">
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
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Type a question..."
          className="chatbot-text-input"
          disabled={state.isThinking || closing}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="chatbot-send-button"
          aria-label="Send"
          disabled={!input.trim() || state.isThinking || closing}
          onClick={handleSend}
        >
          <SendHorizontal size={16} />
        </Button>
      </div>
    </div>
  );
}
