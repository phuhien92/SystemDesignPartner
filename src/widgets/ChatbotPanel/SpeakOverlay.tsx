import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { ChevronDown, ChevronUp, Keyboard, Mic, MicOff, PhoneOff, SendHorizontal, Square } from "lucide-react";
import { Button } from "../../shared/components/ui/button";
import { Input } from "../../shared/components/ui/input";
import { GlassFace } from "../../shared/components";
import type { LiveInterviewApi } from "../../processes/chatbot/useLiveInterview";
import { orbState, type OrbState } from "../../shared/lib/orb/orbState";
import { OrbEyes } from "./OrbEyes";
import { OrbSquares } from "./OrbSquares";

const ORB_LABEL: Record<OrbState, string> = {
  off: "Not started",
  connecting: "Connecting…",
  listening: "Listening…",
  interviewer: "Interviewer speaking",
  you: "You are speaking",
  thinking: "Thinking…",
  muted: "Muted",
};

// savesCaptions: this Speak session belongs to a saved interview, so its captions are kept and sent for feedback.
type Props = { liveInterview: LiveInterviewApi; question: string; canvasEditedAtRef: MutableRefObject<number>; savesCaptions?: boolean };

// The spoken interview: the interviewer is a flat ink orb with eyes at the bottom right of the
// canvas, with a captions card beside it. Captions live in memory; only a saved interview writes them (savesCaptions).
export function SpeakOverlay({ liveInterview, question, canvasEditedAtRef, savesCaptions = false }: Props) {
  const { live, startBlockedReason, provider } = liveInterview;
  const rootRef = useRef<HTMLDivElement>(null);
  const captionsEndRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [text, setText] = useState("");
  const announcedRef = useRef(new Set<string>());
  const [announcement, setAnnouncement] = useState<{ key: string; text: string } | null>(null);
  const state = orbState({ ...live, awaitingReply: live.awaitingReplySince !== null });
  // A candidate caption waiting for its transcript has no words yet.
  const shown = live.captions.filter((c) => c.text !== "");
  const active = live.status === "live" || live.status === "connecting";
  const holdToTalk = live.status === "live" && live.mode === "push";
  const { pushToTalkStart, pushToTalkEnd } = liveInterview;

  // The newest caption to become complete is announced, whatever its place in the list: the candidate's
  // transcript can finish after the reply it preceded has started streaming.
  useEffect(() => {
    if (live.captions.length === 0) {
      announcedRef.current.clear();
      setAnnouncement(null);
      return;
    }
    const fresh = live.captions.filter((c) => c.final && !announcedRef.current.has(`${c.role}-${c.id}`));
    if (fresh.length === 0) return;
    fresh.forEach((c) => announcedRef.current.add(`${c.role}-${c.id}`));
    const last = fresh[fresh.length - 1];
    setAnnouncement({ key: `${last.role}-${last.id}`, text: last.text });
  }, [live.captions]);

  useEffect(() => {
    captionsEndRef.current?.scrollIntoView({ block: "end" });
  }, [live.captions]);

  useEffect(() => {
    if (!holdToTalk) return;
    // Only while focus is inside this overlay: Space also pans the canvas and types in other fields.
    const isSpace = (e: KeyboardEvent) =>
      e.code === "Space" &&
      e.target instanceof Node &&
      !!rootRef.current?.contains(e.target) &&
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

  function send() {
    const trimmed = text.trim();
    if (!trimmed) return;
    liveInterview.sendText(trimmed);
    setText("");
  }

  const savedNote =
    "Your voice is not saved. Captions of both sides are saved on this computer with times as part of this interview, and are sent to your Judge model when you end the interview to write feedback.";
  const orbClick = live.status === "idle" ? liveInterview.requestStart : undefined;

  const providerChoice = (
    <div className="chatbot-live-row" role="group" aria-label="Voice provider">
      <Button type="button" size="sm" variant={provider === "gemini" ? "secondary" : "ghost"} aria-pressed={provider === "gemini"} onClick={() => liveInterview.chooseProvider("gemini")}>
        Gemini (free)
      </Button>
      <Button type="button" size="sm" variant={provider === "openai" ? "secondary" : "ghost"} aria-pressed={provider === "openai"} onClick={() => liveInterview.chooseProvider("openai")}>
        OpenAI (paid)
      </Button>
    </div>
  );

  return (
    <div className="speak-overlay" ref={rootRef} tabIndex={-1}>
      <div className="speak-captions" data-collapsed={collapsed} role="group" aria-label="Interview captions">
        <div className="speak-captions-head">
          <span role="status">{live.status === "consent" ? "Before you start" : ORB_LABEL[state]}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={collapsed ? "Show captions" : "Hide captions"}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
          >
            {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </Button>
        </div>

        {!collapsed && (
          <>
            {live.status === "consent" ? (
              <div className="speak-captions-body">
                {providerChoice}
                {provider === "gemini" ? (
                  <>
                    <p>
                      The interviewer is an AI voice. While the session runs, your microphone audio is sent to Google
                      (Gemini), which replies in speech. This uses your Gemini API key and is free of charge on a free
                      key. {savesCaptions ? savedNote : "Audio and captions are not saved or recorded by this app."}
                    </p>
                    <p>
                      Google may use what you say and its replies to improve its products, and people may review it,
                      when the key is on the free tier. Do not share anything sensitive. A free key may not be used for
                      people in the European Economic Area, Switzerland or the United Kingdom: use a paid key there.
                    </p>
                  </>
                ) : (
                  <p>
                    The interviewer is an AI voice. While the session runs, your microphone audio is sent to OpenAI,
                    which replies in speech. OpenAI bills this to your API key by usage (audio and text tokens),
                    separately from OpenRouter. {savesCaptions ? savedNote : "Audio and captions are not saved or recorded."}
                  </p>
                )}
                {startBlockedReason && <span className="chatbot-live-error" role="alert">{startBlockedReason}</span>}
                <div className="chatbot-live-row">
                  <Button type="button" size="sm" onClick={liveInterview.confirmStart} disabled={!!startBlockedReason}>
                    <Mic size={14} /> Allow microphone and start
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={liveInterview.cancelConsent}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="speak-captions-body" aria-label="Live captions">
                {shown.length === 0 && (
                  <span className="chatbot-live-hint">
                    {live.status === "idle"
                      ? question.trim()
                        ? "Press the orb to start a spoken interview."
                        : "Generate a question first."
                      : "Captions will show here"}
                  </span>
                )}
                {shown.map((caption) => (
                  <div
                    key={`${caption.role}-${caption.id}`}
                    className={caption.interrupted ? "speak-caption--cut" : caption.final ? "" : "speak-caption--live"}
                  >
                    <span className="speak-caption-who">{caption.role === "user" ? "You" : "Interviewer"}</span>
                    {caption.text}
                    {caption.interrupted && <span className="speak-caption-cut">Cut off: the rest may not have been heard</span>}
                  </div>
                ))}
                <div ref={captionsEndRef} />
                {/* A new child per completed caption, so equal text twice is announced twice. */}
                <div className="sr-only" aria-live="polite">
                  {announcement && <div key={announcement.key}>{announcement.text}</div>}
                </div>
              </div>
            )}

            {live.status === "idle" && providerChoice}
            {live.status === "idle" && (
              <div className="chatbot-live-row">
                <Button type="button" size="sm" onClick={liveInterview.requestStart} disabled={!!startBlockedReason}>
                  <Mic size={14} /> Start speaking
                </Button>
                {startBlockedReason && <span className="chatbot-live-hint">{startBlockedReason}</span>}
              </div>
            )}
            {live.error && <span className="chatbot-live-error" role="alert">{live.error}</span>}
            {live.notice && <span className="chatbot-live-error" role="alert">{live.notice}</span>}

            {active && (
              <>
                <div className="chatbot-live-row">
                  <Button type="button" variant="outline" size="sm" onClick={liveInterview.toggleMute} aria-pressed={live.muted} disabled={live.status !== "live"}>
                    {live.muted ? <MicOff size={14} /> : <Mic size={14} />} {live.muted ? "Unmute" : "Mute"}
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={liveInterview.stopReply} disabled={live.status !== "live"}>
                    <Square size={14} /> Stop reply
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setKeyboard((k) => !k)} aria-pressed={keyboard} disabled={live.status !== "live"}>
                    <Keyboard size={14} /> Keyboard
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={liveInterview.end}>
                    <PhoneOff size={14} /> End
                  </Button>
                </div>
                <div className="chatbot-live-row">
                  <Button type="button" variant={live.mode === "auto" ? "secondary" : "ghost"} size="sm" aria-pressed={live.mode === "auto"} onClick={() => liveInterview.setMode("auto")}>
                    Hands-free
                  </Button>
                  <Button type="button" variant={live.mode === "push" ? "secondary" : "ghost"} size="sm" aria-pressed={live.mode === "push"} onClick={() => liveInterview.setMode("push")}>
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
                      onKeyDown={(e) => {
                        if (e.code !== "Space" && e.code !== "Enter") return;
                        e.preventDefault();
                        if (!e.repeat) liveInterview.pushToTalkStart();
                      }}
                      onKeyUp={(e) => {
                        if (e.code !== "Space" && e.code !== "Enter") return;
                        e.preventDefault();
                        liveInterview.pushToTalkEnd();
                      }}
                      onBlur={() => live.pushHeld && liveInterview.pushToTalkEnd()}
                    >
                      Hold to talk
                    </Button>
                  )}
                </div>
                {live.status === "live" && provider === "openai" && (
                  <span className="chatbot-live-hint">Audio so far ≈ ${live.estimatedCostUsd.toFixed(2)}, estimate</span>
                )}
                {keyboard && (
                  <div className="chatbot-live-row speak-typed-row">
                    <Input
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          send();
                        }
                      }}
                      placeholder="Type a line to say aloud"
                      aria-label="Type to the interviewer"
                    />
                    <Button type="button" variant="ghost" size="icon" aria-label="Send" disabled={!text.trim()} onClick={send}>
                      <SendHorizontal size={14} />
                    </Button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      <button
        type="button"
        className="speak-orb"
        data-state={state}
        aria-label={`Interviewer: ${ORB_LABEL[state]}`}
        onClick={orbClick}
        disabled={live.status === "idle" ? !!startBlockedReason : true}
      >
        <GlassFace size={60} shape="circle" gaze="none" squares="none" />
        <OrbSquares state={state} />
        <OrbEyes state={state} active={active} canvasEditedAtRef={canvasEditedAtRef} cutInAt={live.cutInAt} />
      </button>
    </div>
  );
}
