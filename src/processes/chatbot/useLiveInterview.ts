import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildLiveInterviewerInstructions,
  LIVE_OPENING_INSTRUCTION,
  LIVE_RESUME_INSTRUCTION,
} from "../../features/chatbot/api/buildLiveInterviewerPrompt";
import { GeminiLiveSession } from "../../shared/lib/geminiLive/GeminiLiveSession";
import { RealtimeSession, type CaptionEffect, type RealtimeCallbacks } from "../../shared/lib/realtime/RealtimeSession";
import {
  awaitingSinceAtDeadline,
  awaitingTimeoutMs,
  waitStep,
  type AwaitingEvent,
} from "../../shared/lib/orb/orbState";
import {
  estimateAudioCostUsd,
  lifetimeAction,
  type TurnMode,
} from "../../shared/lib/realtime/realtimeProtocol";

export type LiveCaption = {
  id: string;
  role: "user" | "assistant";
  text: string;
  final: boolean;
  // The interviewer was cut off. The text may include a part that was never heard,
  // because the transcript can finish before the audio does.
  interrupted?: boolean;
  // Session-clock milliseconds (pauses left out) when the caption began and when it last changed.
  startMs: number;
  endMs: number;
};

export type LiveInterviewState = {
  // consent: the notice is showing and nothing has been captured or sent yet.
  status: "idle" | "consent" | "connecting" | "live";
  mode: TurnMode;
  muted: boolean;
  pushHeld: boolean;
  interviewerSpeaking: boolean;
  candidateSpeaking: boolean;
  // When a turn (spoken, pushed, typed, or the opening) was sent or queued and began waiting for reply audio;
  // null when no reply is pending. The service may not have accepted the turn. The orb shows Thinking meanwhile.
  awaitingReplySince: number | null;
  // The reply to the current turn has begun; see waitStep.
  replyStarted: boolean;
  // When the interviewer was last cut off, for the orb's startle.
  cutInAt: number;
  captions: LiveCaption[];
  estimatedCostUsd: number;
  notice?: string;
  // Kept after a session ends so the candidate can still read what was said.
  error?: string;
};

const idleState: LiveInterviewState = {
  status: "idle",
  mode: "auto",
  muted: false,
  pushHeld: false,
  interviewerSpeaking: false,
  candidateSpeaking: false,
  awaitingReplySince: null,
  replyStarted: false,
  cutInAt: 0,
  captions: [],
  estimatedCostUsd: 0,
};

// scope changes (canvas switch, chatbot turned off) end the session; recordingWithAudio blocks starting one.
// chatMicActive: the typed chat's own voice input is listening or transcribing; two microphones would mix the conversations.
type Options = {
  provider: "gemini" | "openai";
  onProviderChange: (provider: "gemini" | "openai") => void;
  geminiKeySet: boolean;
  model: string; question: string; scope: string; recordingWithAudio: boolean; chatMicActive: boolean;
  // Reads the session clock; captions are stamped with it so they line up with the board and chat.
  getElapsedMs?: () => number;
  // Set while the interview is being ended: no Speak session may start until it is saved.
  closingReason?: string;
};

function waitAfter(
  prev: LiveInterviewState,
  event: AwaitingEvent,
): Pick<LiveInterviewState, "awaitingReplySince" | "replyStarted"> {
  const next = waitStep({ since: prev.awaitingReplySince, replyStarted: prev.replyStarted }, event, Date.now(), {
    live: prev.status === "live",
    muted: prev.muted,
  });
  return { awaitingReplySince: next.since, replyStarted: next.replyStarted };
}

function mergeCaption(captions: LiveCaption[], effect: CaptionEffect, nowMs: number): LiveCaption[] {
  const index = captions.findIndex((c) => c.id === effect.itemId && c.role === effect.role);
  if (index === -1) {
    return [
      ...captions,
      { id: effect.itemId, role: effect.role, text: effect.text, final: effect.final, startMs: nowMs, endMs: nowMs },
    ];
  }
  const existing = captions[index];
  const text = effect.final ? effect.text : existing.text + effect.text;
  return captions.map((c, i) => (i === index ? { ...c, text, final: effect.final, endMs: nowMs } : c));
}

function interruptCaption(captions: LiveCaption[], itemId: string, nowMs: number): LiveCaption[] {
  return captions.map((c) =>
    c.id === itemId && c.role === "assistant" ? { ...c, final: true, interrupted: true, endMs: nowMs } : c,
  );
}

// Live captions live in this hook's memory. They reach disk only when an interview ends, through
// collectCaptions(); outside an interview nothing is written.
export function useLiveInterview({
  provider,
  onProviderChange,
  geminiKeySet,
  model,
  question,
  scope,
  recordingWithAudio,
  chatMicActive,
  getElapsedMs,
  closingReason,
}: Options) {
  const [live, setLive] = useState<LiveInterviewState>(idleState);
  const [keyStored, setKeyStored] = useState(false);
  const sessionRef = useRef<RealtimeSession | GeminiLiveSession | null>(null);
  const modeRef = useRef<TurnMode>("auto");
  const startedAtRef = useRef(0);
  const lastActivityRef = useRef(0);
  const warnedRef = useRef(false);
  const getElapsedMsRef = useRef(getElapsedMs);
  getElapsedMsRef.current = getElapsedMs;
  // The interview's own caption log, fed straight from the provider callbacks so it does not depend on the overlay:
  // a new Speak session (they end at 30 minutes), a settings change or a closed overlay never drops earlier captions.
  const logRef = useRef<LiveCaption[]>([]);
  const keepLogRef = useRef(false);
  // Each Speak session numbers its own turns from zero, so the log tells sessions apart by this prefix.
  const voiceSessionRef = useRef(0);
  const candidateMsRef = useRef(0);
  const interviewerMsRef = useRef(0);
  const speakingSinceRef = useRef<{ candidate: number | null; interviewer: number | null }>({
    candidate: null,
    interviewer: null,
  });

  const patch = useCallback((partial: Partial<LiveInterviewState>) => {
    setLive((prev) => ({ ...prev, ...partial }));
  }, []);

  const refreshKey = useCallback(async () => {
    const status = await window.liveAPI.keyStatus();
    setKeyStored(status.stored);
  }, []);

  useEffect(() => {
    void refreshKey();
  }, [refreshKey]);

  const keyBlockedReason =
    provider === "gemini" && !geminiKeySet
      ? "Add a Gemini API key in Settings to use live voice."
      : provider === "openai" && !keyStored
        ? "Add an OpenAI API key in Settings to use live voice."
        : undefined;

  const startBlockedReason = closingReason
    ? closingReason
    : recordingWithAudio
    ? "End the recording first: an audio recording would capture the live conversation."
    : chatMicActive
      ? "Stop the chat microphone first."
      : keyBlockedReason ?? (!question.trim() ? "Generate a question first." : undefined);

  const requestStart = useCallback(() => {
    if (startBlockedReason) return;
    void refreshKey();
    setLive({ ...idleState, status: "consent", mode: modeRef.current });
  }, [startBlockedReason, refreshKey]);

  const cancelConsent = useCallback(() => {
    setLive((prev) => (prev.status === "consent" ? { ...idleState, mode: prev.mode } : prev));
  }, []);

  const trackSpeaking = useCallback((who: "candidate" | "interviewer", speaking: boolean) => {
    const since = speakingSinceRef.current;
    const now = Date.now();
    if (speaking) {
      lastActivityRef.current = now;
      if (since[who] === null) since[who] = now;
    } else if (since[who] !== null) {
      const spent = now - since[who]!;
      since[who] = null;
      if (who === "candidate") candidateMsRef.current += spent;
      else interviewerMsRef.current += spent;
    }
    setLive((prev) => ({
      ...prev,
      candidateSpeaking: who === "candidate" ? speaking : prev.candidateSpeaking,
      interviewerSpeaking: who === "interviewer" ? speaking : prev.interviewerSpeaking,
      ...(who === "candidate" && speaking ? waitAfter(prev, "turn-began") : {}),
      estimatedCostUsd: estimateAudioCostUsd(candidateMsRef.current, interviewerMsRef.current),
    }));
  }, []);

  // Called from the consent button: this click is the only thing that opens the microphone.
  const confirmStart = useCallback(() => {
    if (startBlockedReason || sessionRef.current) return;
    if (!keepLogRef.current) logRef.current = [];
    const voiceSession = ++voiceSessionRef.current;
    const scoped = (itemId: string) => `${voiceSession}:${itemId}`;
    candidateMsRef.current = 0;
    interviewerMsRef.current = 0;
    speakingSinceRef.current = { candidate: null, interviewer: null };
    warnedRef.current = false;
    startedAtRef.current = Date.now();
    lastActivityRef.current = Date.now();
    setLive((prev) => ({ ...idleState, status: "connecting", mode: prev.mode }));
    const callbacks: RealtimeCallbacks = {
      onCaption: (effect) => {
        lastActivityRef.current = Date.now();
        const nowMs = getElapsedMsRef.current?.() ?? 0;
        const scopedEffect = { ...effect, itemId: scoped(effect.itemId) };
        logRef.current = mergeCaption(logRef.current, scopedEffect, nowMs);
        setLive((prev) => ({ ...prev, captions: mergeCaption(prev.captions, scopedEffect, nowMs) }));
      },
      onCaptionInterrupted: (itemId) => {
        const nowMs = getElapsedMsRef.current?.() ?? 0;
        logRef.current = interruptCaption(logRef.current, scoped(itemId), nowMs);
        setLive((prev) => ({ ...prev, captions: interruptCaption(prev.captions, scoped(itemId), nowMs) }));
      },
      onTurnSubmitted: () =>
        setLive((prev) => ({ ...prev, ...waitAfter(prev, "turn-submitted") })),
      // Gemini reports every audio packet; only the first of a reply changes anything.
      onReplyStarted: () =>
        setLive((prev) => (prev.replyStarted && prev.awaitingReplySince === null ? prev : { ...prev, ...waitAfter(prev, "reply-started") })),
      onCutIn: () => setLive((prev) => ({ ...prev, cutInAt: Date.now() })),
      onInterviewerSpeaking: (speaking) => trackSpeaking("interviewer", speaking),
      onCandidateSpeaking: (speaking) => trackSpeaking("candidate", speaking),
      onFirstAudio: (ms) => console.info(`[live] first audio ${ms} ms after the turn ended`),
      onNotice: (notice) => patch({ notice }),
      onClosed: (error) => {
        if (sessionRef.current === session) sessionRef.current = null;
        // Captions stay so a failed or ended session can still be read.
        setLive((prev) => ({
          ...idleState,
          mode: prev.mode,
          captions: prev.captions,
          estimatedCostUsd: prev.estimatedCostUsd,
          ...waitAfter(prev, "ended"),
          error,
        }));
      },
    };
    const instructions = buildLiveInterviewerInstructions(question);
    const session =
      provider === "gemini"
        ? new GeminiLiveSession(
            { instructions, openingInstruction: LIVE_OPENING_INSTRUCTION, mode: modeRef.current },
            callbacks,
          )
        : new RealtimeSession(
            {
              model,
              instructions,
              openingInstruction: LIVE_OPENING_INSTRUCTION,
              resumeInstruction: LIVE_RESUME_INSTRUCTION,
              mode: modeRef.current,
            },
            callbacks,
          );
    sessionRef.current = session;
    session.start().then(
      () => setLive((prev) => (sessionRef.current === session ? { ...prev, status: "live", ...waitAfter({ ...prev, status: "live" }, "went-live") } : prev)),
      () => undefined, // onClosed already reported the failure
    );
  }, [provider, model, question, startBlockedReason, patch, trackSpeaking]);

  const end = useCallback(() => {
    sessionRef.current?.end();
    // A consent notice still open at End has captured nothing; close it so it cannot be confirmed afterwards.
    setLive((prev) => (prev.status === "consent" ? { ...idleState, mode: prev.mode } : prev));
  }, []);

  // An interview starts a fresh log and keeps it until it ends; only the interview's own End reads and releases it.
  const beginCaptionLog = useCallback(() => {
    logRef.current = [];
    keepLogRef.current = true;
  }, []);

  const readCaptions = () =>
    logRef.current.map((c) => ({
      role: c.role,
      text: c.text,
      startMs: c.startMs,
      endMs: c.endMs,
      ...(c.interrupted ? { interrupted: true } : {}),
    }));

  // Every caption of the interview so far, earlier Speak sessions first.
  const collectCaptions = useCallback(() => {
    const captions = readCaptions();
    logRef.current = [];
    keepLogRef.current = false;
    return captions;
  }, []);

  // The same captions without ending the log, for the interview draft.
  const peekCaptions = useCallback(() => readCaptions(), []);

  // An interrupted interview's captions go back into a fresh log; their ids cannot meet a new Speak session's.
  const restoreCaptions = useCallback(
    (captions: readonly { role: "user" | "assistant"; text: string; startMs: number; endMs: number; interrupted?: boolean }[]) => {
      logRef.current = captions.map((c, i) => ({ ...c, id: `resumed-${i}`, final: true }));
      keepLogRef.current = true;
    },
    [],
  );

  // A session left open bills until it ends: warn near the cap, then end it, and end one nobody is using.
  useEffect(() => {
    if (live.status !== "live") return;
    const timer = setInterval(() => {
      const now = Date.now();
      const action = lifetimeAction(now - startedAtRef.current, now - lastActivityRef.current);
      if (action === "warn" && !warnedRef.current) {
        warnedRef.current = true;
        patch({ notice: "This live session ends at 30 minutes. Start a new one to keep going." });
      } else if (action === "end-cap" || action === "end-idle") {
        const session = sessionRef.current;
        if (!session) return;
        session.end();
        patch({
          error:
            action === "end-cap"
              ? "The live session reached its 30 minute limit and ended."
              : "The live session ended after 5 minutes without activity.",
        });
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [live.status, patch]);

  // Reply audio that never starts must not leave the orb thinking. Each wait has its own deadline.
  const awaitingSince = live.awaitingReplySince;
  useEffect(() => {
    if (awaitingSince === null) return;
    const timer = setTimeout(
      () => setLive((prev) => ({ ...prev, awaitingReplySince: awaitingSinceAtDeadline(prev.awaitingReplySince, awaitingSince) })),
      awaitingTimeoutMs(awaitingSince, Date.now()),
    );
    return () => clearTimeout(timer);
  }, [awaitingSince]);

  const toggleMute = useCallback(() => {
    setLive((prev) => {
      const muted = !prev.muted;
      sessionRef.current?.setMuted(muted);
      return { ...prev, muted, ...(muted ? waitAfter(prev, "muted") : {}) };
    });
  }, []);

  const setMode = useCallback(
    (mode: TurnMode) => {
      modeRef.current = mode;
      sessionRef.current?.setMode(mode);
      patch({ mode, pushHeld: false });
    },
    [patch],
  );

  const pushToTalkStart = useCallback(() => {
    lastActivityRef.current = Date.now();
    sessionRef.current?.pushToTalkStart();
    setLive((prev) => ({ ...prev, pushHeld: true, ...waitAfter(prev, "turn-began") }));
  }, []);

  const pushToTalkEnd = useCallback(() => {
    sessionRef.current?.pushToTalkEnd();
    patch({ pushHeld: false });
  }, [patch]);

  const stopReply = useCallback(() => {
    sessionRef.current?.stopReply();
    setLive((prev) => ({ ...prev, ...waitAfter(prev, "reply-stopped") }));
  }, []);
  const sendText = useCallback(
    (text: string) => {
      lastActivityRef.current = Date.now();
      setLive((prev) => ({ ...prev, ...waitAfter(prev, "turn-began") }));
      sessionRef.current?.sendText(text);
    },
    [],
  );

  useEffect(() => () => sessionRef.current?.end(), []);

  // A new canvas or a disabled chatbot leaves no controls to end the session with, so end it and clear captions.
  const scopeRef = useRef(scope);
  useEffect(() => {
    if (scopeRef.current === scope) return;
    scopeRef.current = scope;
    if (!keepLogRef.current) logRef.current = [];
    sessionRef.current?.end();
    setLive((prev) => ({ ...idleState, mode: prev.mode }));
  }, [scope]);

  return {
    live,
    keyStored,
    provider,
    chooseProvider: onProviderChange,
    refreshKey,
    keyBlockedReason,
    beginCaptionLog,
    collectCaptions,
    peekCaptions,
    restoreCaptions,
    startBlockedReason,
    requestStart,
    cancelConsent,
    confirmStart,
    end,
    toggleMute,
    setMode,
    pushToTalkStart,
    pushToTalkEnd,
    stopReply,
    sendText,
  };
}

export type LiveInterviewApi = ReturnType<typeof useLiveInterview>;
