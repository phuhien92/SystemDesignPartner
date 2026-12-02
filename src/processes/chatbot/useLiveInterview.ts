import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildLiveInterviewerInstructions,
  LIVE_OPENING_INSTRUCTION,
} from "../../features/chatbot/api/buildLiveInterviewerPrompt";
import { RealtimeSession, type CaptionEffect } from "../../shared/lib/realtime/RealtimeSession";
import type { TurnMode } from "../../shared/lib/realtime/realtimeProtocol";

export type LiveCaption = { id: string; role: "user" | "assistant"; text: string; final: boolean };

export type LiveInterviewState = {
  // consent: the notice is showing and nothing has been captured or sent yet.
  status: "idle" | "consent" | "connecting" | "live";
  mode: TurnMode;
  muted: boolean;
  pushHeld: boolean;
  interviewerSpeaking: boolean;
  candidateSpeaking: boolean;
  captions: LiveCaption[];
  notice?: string;
  error?: string;
};

const idleState: LiveInterviewState = {
  status: "idle",
  mode: "auto",
  muted: false,
  pushHeld: false,
  interviewerSpeaking: false,
  candidateSpeaking: false,
  captions: [],
};

type Options = { apiKey: string; model: string; question: string };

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
export function useLiveInterview({ apiKey, model, question }: Options) {
  const [live, setLive] = useState<LiveInterviewState>(idleState);
  const sessionRef = useRef<RealtimeSession | null>(null);
  const modeRef = useRef<TurnMode>("auto");

  const patch = useCallback((partial: Partial<LiveInterviewState>) => {
    setLive((prev) => ({ ...prev, ...partial }));
  }, []);

  const startBlockedReason = !apiKey.trim()
    ? "Add an OpenAI API key in Settings to use live voice."
    : !question.trim()
      ? "Generate a question first."
      : undefined;

  const requestStart = useCallback(() => {
    if (startBlockedReason) return;
    setLive({ ...idleState, status: "consent", mode: modeRef.current });
  }, [startBlockedReason]);

  const cancelConsent = useCallback(() => {
    setLive((prev) => (prev.status === "consent" ? { ...idleState, mode: prev.mode } : prev));
  }, []);

  // Called from the consent button: this click is the only thing that opens the microphone.
  const confirmStart = useCallback(() => {
    if (startBlockedReason || sessionRef.current) return;
    setLive((prev) => ({ ...idleState, status: "connecting", mode: prev.mode }));
    const session = new RealtimeSession(
      {
        apiKey,
        model,
        instructions: buildLiveInterviewerInstructions(question),
        openingInstruction: LIVE_OPENING_INSTRUCTION,
        mode: modeRef.current,
      },
      {
        onCaption: (effect) => setLive((prev) => ({ ...prev, captions: mergeCaption(prev.captions, effect) })),
        onInterviewerSpeaking: (interviewerSpeaking) => patch({ interviewerSpeaking }),
        onCandidateSpeaking: (candidateSpeaking) => patch({ candidateSpeaking }),
        onFirstAudio: (ms) => console.info(`[live] first audio ${ms} ms after the turn ended`),
        onNotice: (notice) => patch({ notice }),
        onClosed: (error) => {
          if (sessionRef.current === session) sessionRef.current = null;
          setLive((prev) => ({ ...idleState, mode: prev.mode, error }));
        },
      },
    );
    sessionRef.current = session;
    session.start().then(
      () => setLive((prev) => (sessionRef.current === session ? { ...prev, status: "live" } : prev)),
      () => undefined, // onClosed already reported the failure
    );
  }, [apiKey, model, question, startBlockedReason, patch]);

  const end = useCallback(() => {
    sessionRef.current?.end();
  }, []);

  const toggleMute = useCallback(() => {
    setLive((prev) => {
      const muted = !prev.muted;
      sessionRef.current?.setMuted(muted);
      return { ...prev, muted };
    });
  }, []);

  const setMode = useCallback((mode: TurnMode) => {
    modeRef.current = mode;
    sessionRef.current?.setMode(mode);
    patch({ mode, pushHeld: false });
  }, [patch]);

  const pushToTalkStart = useCallback(() => {
    sessionRef.current?.pushToTalkStart();
    patch({ pushHeld: true });
  }, [patch]);

  const pushToTalkEnd = useCallback(() => {
    sessionRef.current?.pushToTalkEnd();
    patch({ pushHeld: false });
  }, [patch]);

  const stopReply = useCallback(() => sessionRef.current?.stopReply(), []);
  const sendText = useCallback((text: string) => sessionRef.current?.sendText(text), []);

  useEffect(() => () => sessionRef.current?.end(), []);

  return {
    live,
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
