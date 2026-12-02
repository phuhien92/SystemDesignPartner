import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildLiveInterviewerInstructions,
  LIVE_OPENING_INSTRUCTION,
} from "../../features/chatbot/api/buildLiveInterviewerPrompt";
import { GeminiLiveSession } from "../../shared/lib/geminiLive/GeminiLiveSession";
import { RealtimeSession, type CaptionEffect, type RealtimeCallbacks } from "../../shared/lib/realtime/RealtimeSession";
import {
  AWAITING_REPLY_CAP_MS,
  awaitingSinceAfter,
  awaitingSinceAtDeadline,
  type AwaitingEvent,
} from "../../shared/lib/orb/orbState";
import {
  estimateAudioCostUsd,
  lifetimeAction,
  MIN_PUSH_TO_TALK_MS,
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
};

export type LiveInterviewState = {
  // consent: the notice is showing and nothing has been captured or sent yet.
  status: "idle" | "consent" | "connecting" | "live";
  mode: TurnMode;
  muted: boolean;
  pushHeld: boolean;
  interviewerSpeaking: boolean;
  candidateSpeaking: boolean;
  // When the candidate's accepted turn (spoken, pushed, typed, or the opening) began waiting for reply audio;
  // null when no reply is pending. The orb shows Thinking meanwhile.
  awaitingReplySince: number | null;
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
};

// A null event leaves the wait as it is. pushAccepted matters only for push-released: a tap shorter than
// the providers' minimum is discarded, so no reply is coming.
function waitAfter(prev: LiveInterviewState, event: AwaitingEvent | null, pushAccepted = false): number | null {
  if (event === null) return prev.awaitingReplySince;
  return awaitingSinceAfter(prev.awaitingReplySince, event, Date.now(), {
    live: prev.status === "live",
    muted: prev.muted,
    mode: prev.mode,
    pushAccepted,
  });
}

function mergeCaption(captions: LiveCaption[], effect: CaptionEffect): LiveCaption[] {
  const index = captions.findIndex((c) => c.id === effect.itemId && c.role === effect.role);
  if (index === -1) {
    return [...captions, { id: effect.itemId, role: effect.role, text: effect.text, final: effect.final }];
  }
  const existing = captions[index];
  const text = effect.final ? effect.text : existing.text + effect.text;
  return captions.map((c, i) => (i === index ? { ...c, text, final: effect.final } : c));
}

// Live captions live only in this hook's memory: they are never written to the
// chat history, the recording, or the judge input.
export function useLiveInterview({
  provider,
  onProviderChange,
  geminiKeySet,
  model,
  question,
  scope,
  recordingWithAudio,
  chatMicActive,
}: Options) {
  const [live, setLive] = useState<LiveInterviewState>(idleState);
  const [keyStored, setKeyStored] = useState(false);
  const sessionRef = useRef<RealtimeSession | GeminiLiveSession | null>(null);
  const modeRef = useRef<TurnMode>("auto");
  const startedAtRef = useRef(0);
  const lastActivityRef = useRef(0);
  const warnedRef = useRef(false);
  const candidateMsRef = useRef(0);
  const interviewerMsRef = useRef(0);
  const speakingSinceRef = useRef<{ candidate: number | null; interviewer: number | null }>({
    candidate: null,
    interviewer: null,
  });

  const pushHeldAtRef = useRef<number | null>(null);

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

  const startBlockedReason = recordingWithAudio
    ? "End the recording first: an audio recording would capture the live conversation."
    : chatMicActive
      ? "Stop the chat microphone first."
      : provider === "gemini" && !geminiKeySet
        ? "Add a Gemini API key in Settings to use live voice."
        : provider === "openai" && !keyStored
          ? "Add an OpenAI API key in Settings to use live voice."
          : !question.trim()
            ? "Generate a question first."
            : undefined;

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
      awaitingReplySince: waitAfter(prev, who === "candidate" ? (speaking ? "candidate-started" : "candidate-stopped") : speaking ? "interviewer-started" : null),
      estimatedCostUsd: estimateAudioCostUsd(candidateMsRef.current, interviewerMsRef.current),
    }));
  }, []);

  // Called from the consent button: this click is the only thing that opens the microphone.
  const confirmStart = useCallback(() => {
    if (startBlockedReason || sessionRef.current) return;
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
        setLive((prev) => ({ ...prev, captions: mergeCaption(prev.captions, effect) }));
      },
      onCaptionInterrupted: (itemId) =>
        setLive((prev) => ({
          ...prev,
          cutInAt: Date.now(),
          captions: prev.captions.map((c) =>
            c.id === itemId && c.role === "assistant" ? { ...c, final: true, interrupted: true } : c,
          ),
        })),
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
            { model, instructions, openingInstruction: LIVE_OPENING_INSTRUCTION, mode: modeRef.current },
            callbacks,
          );
    sessionRef.current = session;
    session.start().then(
      () => setLive((prev) => (sessionRef.current === session ? { ...prev, status: "live", awaitingReplySince: awaitingSinceAfter(null, "went-live", Date.now(), { live: true, muted: false, mode: prev.mode, pushAccepted: false }) } : prev)),
      () => undefined, // onClosed already reported the failure
    );
  }, [provider, model, question, startBlockedReason, patch, trackSpeaking]);

  const end = useCallback(() => {
    sessionRef.current?.end();
  }, []);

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
      Math.max(0, awaitingSince + AWAITING_REPLY_CAP_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [awaitingSince]);

  const toggleMute = useCallback(() => {
    setLive((prev) => {
      const muted = !prev.muted;
      sessionRef.current?.setMuted(muted);
      return { ...prev, muted, awaitingReplySince: muted ? null : prev.awaitingReplySince };
    });
  }, []);

  const setMode = useCallback(
    (mode: TurnMode) => {
      modeRef.current = mode;
      sessionRef.current?.setMode(mode);
      pushHeldAtRef.current = null;
      patch({ mode, pushHeld: false });
    },
    [patch],
  );

  const pushToTalkStart = useCallback(() => {
    lastActivityRef.current = Date.now();
    sessionRef.current?.pushToTalkStart();
    if (pushHeldAtRef.current === null && modeRef.current === "push") pushHeldAtRef.current = performance.now();
    setLive((prev) => ({ ...prev, pushHeld: true, awaitingReplySince: null }));
  }, []);

  const pushToTalkEnd = useCallback(() => {
    sessionRef.current?.pushToTalkEnd();
    const heldMs = pushHeldAtRef.current === null ? 0 : performance.now() - pushHeldAtRef.current;
    pushHeldAtRef.current = null;
    setLive((prev) => ({
      ...prev,
      pushHeld: false,
      awaitingReplySince: waitAfter(prev, "push-released", prev.pushHeld && heldMs >= MIN_PUSH_TO_TALK_MS),
    }));
  }, []);

  const stopReply = useCallback(() => {
    sessionRef.current?.stopReply();
    setLive((prev) => ({ ...prev, awaitingReplySince: null }));
  }, []);
  const sendText = useCallback(
    (text: string) => {
      lastActivityRef.current = Date.now();
      sessionRef.current?.sendText(text);
      setLive((prev) => ({ ...prev, awaitingReplySince: waitAfter(prev, "typed-line") }));
    },
    [],
  );

  useEffect(() => () => sessionRef.current?.end(), []);

  // A new canvas or a disabled chatbot leaves no controls to end the session with, so end it and clear captions.
  const scopeRef = useRef(scope);
  useEffect(() => {
    if (scopeRef.current === scope) return;
    scopeRef.current = scope;
    sessionRef.current?.end();
    setLive((prev) => ({ ...idleState, mode: prev.mode }));
  }, [scope]);

  return {
    live,
    keyStored,
    provider,
    chooseProvider: onProviderChange,
    refreshKey,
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
