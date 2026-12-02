import { useEffect, useRef, useState } from "react";
import { Headphones, Loader2, MessageCircle, Mic, MicOff, PhoneOff, SendHorizontal, Square, X, MessageCircleX } from "lucide-react";
import type { ChatbotMessage, ChatbotState } from "../../entities/chatbot";
import { Button } from "../../shared/components/ui/button";
import { Input } from "../../shared/components/ui/input";
import { ScrollArea } from "../../shared/components/ui/scroll-area";
import type { LiveInterviewApi } from "../../processes/chatbot/useLiveInterview";

type ChatbotPanelProps = {
  state: ChatbotState;
  onSend: (text: string) => void;
  onStartListening: () => void;
  onStopListening: () => void;
  onToggle: () => void;
  onClear: () => void;
  liveInterview: LiveInterviewApi;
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

function liveStatusLabel(live: LiveInterviewApi["live"]): string {
  if (live.status === "connecting") return "Connecting…";
  if (live.muted) return "Muted";
  if (live.interviewerSpeaking) return "Interviewer speaking";
  if (live.candidateSpeaking) return "You are speaking";
  return live.mode === "push" ? "Hold Space or the button to talk" : "Listening";
}

function LiveControls({ liveInterview }: { liveInterview: LiveInterviewApi }) {
  const { live, startBlockedReason } = liveInterview;

  if (live.status === "idle") {
    return (
      <div className="chatbot-live">
        <Button type="button" variant="outline" size="sm" onClick={liveInterview.requestStart} disabled={!!startBlockedReason}>
          <Headphones size={14} /> Start live interview
        </Button>
        {startBlockedReason && (
          <span className="chatbot-live-hint">{startBlockedReason}</span>
        )}
        {live.error && <span className="chatbot-live-error" role="alert">{live.error}</span>}
      </div>
    );
  }

  if (live.status === "consent") {
    return (
      <div className="chatbot-live chatbot-live--consent" role="group" aria-label="Live interview consent">
        <p>
          The interviewer is an AI voice. While the session runs, your microphone audio is sent to OpenAI, which
          replies in speech. OpenAI bills this to your API key by usage (audio and text tokens), separately from
          OpenRouter. Audio and captions are not saved or recorded.
        </p>
        <div className="chatbot-live-row">
          <Button type="button" size="sm" onClick={liveInterview.confirmStart}>
            <Mic size={14} /> Allow microphone and start
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={liveInterview.cancelConsent}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="chatbot-live">
      <div className="chatbot-live-row">
        <span className={`chatbot-live-status ${live.interviewerSpeaking ? "chatbot-live-status--speaking" : ""}`} role="status">
          {liveStatusLabel(live)}
        </span>
        <span className="chatbot-live-hint">Audio so far ≈ ${live.estimatedCostUsd.toFixed(2)}, estimate</span>
      </div>
      <div className="chatbot-live-row">
        <Button type="button" variant="outline" size="sm" onClick={liveInterview.toggleMute} aria-pressed={live.muted} disabled={live.status !== "live"}>
          {live.muted ? <MicOff size={14} /> : <Mic size={14} />} {live.muted ? "Unmute" : "Mute"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={liveInterview.stopReply} disabled={live.status !== "live"}>
          <Square size={14} /> Stop reply
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={liveInterview.end}>
          <PhoneOff size={14} /> End
        </Button>
      </div>
      <div className="chatbot-live-row">
        <Button
          type="button"
          variant={live.mode === "auto" ? "secondary" : "ghost"}
          size="sm"
          aria-pressed={live.mode === "auto"}
          onClick={() => liveInterview.setMode("auto")}
        >
          Hands-free
        </Button>
        <Button
          type="button"
          variant={live.mode === "push" ? "secondary" : "ghost"}
          size="sm"
          aria-pressed={live.mode === "push"}
          onClick={() => liveInterview.setMode("push")}
        >
          Press to talk
        </Button>
        {live.mode === "push" && (
          <Button
            type="button"
            size="sm"
            className={live.pushHeld ? "chatbot-live-hold--held" : ""}
            onPointerDown={liveInterview.pushToTalkStart}
            onPointerUp={liveInterview.pushToTalkEnd}
            onPointerLeave={() => live.pushHeld && liveInterview.pushToTalkEnd()}
          >
            Hold to talk
          </Button>
        )}
      </div>
      {live.notice && <span className="chatbot-live-error" role="alert">{live.notice}</span>}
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
}: ChatbotPanelProps) {
  const { live } = liveInterview;
  const liveActive = live.status === "live" || live.status === "connecting";
  const [input, setInput] = useState("");
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [state.messages.length, state.isThinking, live.captions]);

  function handleSend() {
    const trimmed = input.trim();
    if (!trimmed) return;
    if (live.status === "live") liveInterview.sendText(trimmed);
    else onSend(trimmed);
    setInput("");
  }

  const panelRef = useRef<HTMLDivElement>(null);
  const holdToTalk = live.status === "live" && live.mode === "push";
  const { pushToTalkStart, pushToTalkEnd } = liveInterview;
  useEffect(() => {
    if (!holdToTalk) return;
    // Only while focus is inside this panel: Space also pans the canvas and types in other fields.
    const isSpace = (e: KeyboardEvent) =>
      e.code === "Space" &&
      e.target instanceof Node &&
      !!panelRef.current?.contains(e.target) &&
      !(e.target instanceof HTMLInputElement) &&
      !(e.target instanceof HTMLButtonElement);
    const down = (e: KeyboardEvent) => {
      if (!isSpace(e)) return;
      e.preventDefault();
      if (!e.repeat) pushToTalkStart();
    };
    const up = (e: KeyboardEvent) => {
      if (isSpace(e)) pushToTalkEnd();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [holdToTalk, pushToTalkStart, pushToTalkEnd]);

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
        <MessageCircle size={22} />
        {liveActive && <span className="chatbot-fab-live" role="status">Live</span>}
        {state.messages.length > 0 && (
          <span className="chatbot-fab-badge">{state.messages.length}</span>
        )}
      </button>
    );
  }

  const hasMessages = state.messages.length > 0 || live.captions.length > 0 || state.isThinking || ((state.isListening || state.isTranscribing) && !!state.voiceTranscript);

  return (
    <div className="chatbot-panel" role="dialog" aria-label="Interviewer chat" ref={panelRef}>
      <div className="chatbot-header">
        <div className="chatbot-header-title">Interviewer Chat</div>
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

      <LiveControls liveInterview={liveInterview} />

      <ScrollArea className="chatbot-messages">
        {!hasMessages && (
          <div className="chatbot-empty-state">
            <MessageCircle size={32} />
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
        {live.captions.length > 0 && (
          <div className="chatbot-live-captions" aria-label="Live captions">
            <span className="chatbot-live-captions-label">Live captions · not saved</span>
            {live.captions.map((caption) => (
              <div
                key={`${caption.role}-${caption.id}`}
                className={`chatbot-message ${caption.role === "user" ? "chatbot-message--user" : "chatbot-message--assistant"} ${caption.final ? "" : "chatbot-message--live"}`}
              >
                <span className="chatbot-message-label">{caption.role === "user" ? "You" : "Interviewer"}</span>
                <span>{caption.text}{caption.interrupted ? " …" : ""}</span>
              </div>
            ))}
          </div>
        )}
        <div ref={scrollEndRef} />
      </ScrollArea>

      {state.error && <div className="chatbot-error">{state.error}</div>}

      <div className="chatbot-input-row">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={`chatbot-mic-button ${state.isListening ? "chatbot-mic-button--listening" : ""} ${state.isTranscribing ? "chatbot-mic-button--transcribing" : ""}`}
          aria-label={state.isListening ? "Stop listening" : state.isTranscribing ? "Transcribing..." : "Start voice input"}
          onClick={state.isListening ? onStopListening : onStartListening}
          disabled={state.isTranscribing || liveActive}
        >
          {state.isListening ? <Square size={14} /> : state.isTranscribing ? <Loader2 size={16} className="chatbot-spinner" /> : <Mic size={16} />}
        </Button>
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Type a question..."
          className="chatbot-text-input"
          disabled={state.isThinking && live.status !== "live"}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="chatbot-send-button"
          aria-label="Send"
          disabled={!input.trim() || (state.isThinking && live.status !== "live")}
          onClick={handleSend}
        >
          <SendHorizontal size={16} />
        </Button>
      </div>
    </div>
  );
}
