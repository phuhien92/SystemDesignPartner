import { useCallback, useRef, useState } from "react";
import type { ChatbotMessage, ChatbotState } from "../../entities/chatbot";
import type { RecordedAction } from "../../features/recorder";
import { askTypedInterviewer, ChatgptPlanRouteError } from "../../features/chatbot";
import { VoiceInput } from "../../features/chatbot";
import { describeChatError } from "../../features/chatbot/lib/describeChatError";
import type { Settings } from "../../features/settings";

const defaultChatbotState: ChatbotState = {
  isOpen: false,
  interviewQuestion: "",
  interviewQuestionFull: "",
  messages: [],
  isThinking: false,
  isListening: false,
  isTranscribing: false,
  voiceTranscript: "",
};

type ChatbotProcessOptions = {
  settings: Settings;
  chatbotStateRef: React.MutableRefObject<ChatbotState>;
  getElapsedMs?: () => number;
  onRecordCustomEvent?: (action: RecordedAction, summary: string) => void;
};

export function useChatbotProcess(options: ChatbotProcessOptions) {
  const { settings, chatbotStateRef, getElapsedMs, onRecordCustomEvent } = options;
  const [chatbotState, setChatbotState] = useState<ChatbotState>(defaultChatbotState);
  const voiceInputRef = useRef<VoiceInput>();
  // A practice keeps its own copy of the typed turns so Clear chat does not drop them, and an answer that arrives
  // after the practice ended or a new one began (a different epoch) is ignored instead of joining the wrong one.
  const turnLogRef = useRef<ChatbotMessage[]>([]);
  const epochRef = useRef(0);
  const voiceSettledRef = useRef<Promise<void>>(Promise.resolve());
  const dictationFromRef = useRef(0);
  // While an interview ends, no new dictation may start.
  const captureLockedRef = useRef(false);

  const updateChatbotState = useCallback((updater: (prev: ChatbotState) => ChatbotState) => {
    setChatbotState((prev) => {
      const next = updater(prev);
      chatbotStateRef.current = next;
      return next;
    });
  }, [chatbotStateRef]);

  const handleSend = useCallback(
    async (question: string, source: "text" | "voice") => {
      // Typed messages sent while an interview is ending would miss the transcript that was just taken.
      if (source === "text" && captureLockedRef.current) return;
      const current = chatbotStateRef.current;
      const epoch = epochRef.current;
      const userMsg: ChatbotMessage = {
        role: "user",
        text: question,
        timestamp: new Date().toISOString(),
        elapsedMs: getElapsedMs?.() ?? 0,
        source,
        ...(source === "voice" ? { spokenFromMs: Math.min(dictationFromRef.current, getElapsedMs?.() ?? 0) } : {}),
      };

      turnLogRef.current = [...turnLogRef.current, userMsg];
      updateChatbotState((prev) => ({
        ...prev,
        messages: [...prev.messages, userMsg],
        isThinking: true,
        error: undefined,
        errorKind: undefined,
        voiceTranscript: "",
      }));

      onRecordCustomEvent?.("candidate_question", `[${source}] ${question}`);

      try {
        const response = await askTypedInterviewer(
          settings,
          window.chatgptPlanAPI,
          current.interviewQuestionFull || current.interviewQuestion,
          [...current.messages, userMsg],
          question,
        );

        const assistantMsg: ChatbotMessage = {
          role: "assistant",
          text: response,
          timestamp: new Date().toISOString(),
          elapsedMs: getElapsedMs?.() ?? 0,
          source: "text",
        };

        if (epoch !== epochRef.current) return;
        turnLogRef.current = [...turnLogRef.current, assistantMsg];
        updateChatbotState((prev) => ({
          ...prev,
          messages: [...prev.messages, assistantMsg],
          isThinking: false,
        }));

        onRecordCustomEvent?.("interviewer_response", response);
      } catch (e) {
        if (epoch !== epochRef.current) return;
        updateChatbotState((prev) => ({
          ...prev,
          isThinking: false,
          error: describeChatError(e),
          errorKind: e instanceof ChatgptPlanRouteError ? e.kind : undefined,
        }));
      }
    },
    [settings, chatbotStateRef, getElapsedMs, onRecordCustomEvent, updateChatbotState],
  );

  const handleStartListening = useCallback(() => {
    if (captureLockedRef.current) return;
    dictationFromRef.current = getElapsedMs?.() ?? 0;
    if (!voiceInputRef.current) {
      voiceInputRef.current = new VoiceInput(settings.geminiApiKey, settings.audioModel);
    } else {
      voiceInputRef.current.updateModel(settings.audioModel);
    }
    voiceInputRef.current.setOnPartialTranscript((text) => {
      updateChatbotState((prev) => ({ ...prev, voiceTranscript: text }));
    });
    voiceInputRef.current.startListening();
    updateChatbotState((prev) => ({ ...prev, isListening: true, voiceTranscript: "" }));
  }, [settings, updateChatbotState, getElapsedMs]);

  const handleStopListening = useCallback(async () => {
    if (!voiceInputRef.current) return;
    updateChatbotState((prev) => ({ ...prev, isListening: false, isTranscribing: true }));
    let settle: () => void = () => undefined;
    voiceSettledRef.current = new Promise<void>((resolve) => {
      settle = resolve;
    });
    try {
      const text = await voiceInputRef.current.stopAndTranscribe();
      if (text.trim()) {
        const { isThinking } = chatbotStateRef.current;
        if (!isThinking) {
          // handleSend records the candidate's turn before its first await, so the dictation is kept once it starts.
          const sent = handleSend(text.trim(), "voice");
          settle();
          await sent;
        } else {
          // The interviewer is still answering the last turn: keep what was said as the candidate's next turn,
          // and let the person send again once the reply is in.
          const spoken: ChatbotMessage = {
            role: "user",
            text: text.trim(),
            timestamp: new Date().toISOString(),
            elapsedMs: getElapsedMs?.() ?? 0,
            source: "voice",
            spokenFromMs: Math.min(dictationFromRef.current, getElapsedMs?.() ?? 0),
          };
          turnLogRef.current = [...turnLogRef.current, spoken];
          updateChatbotState((prev) => ({
            ...prev,
            messages: [...prev.messages, spoken],
            voiceTranscript: "",
          }));
          onRecordCustomEvent?.("candidate_question", `[voice] ${spoken.text}`);
        }
      }
    } catch (err) {
      updateChatbotState((prev) => ({
        ...prev,
        isTranscribing: false,
        error: err instanceof Error ? err.message : "Voice transcription failed",
      }));
    } finally {
      settle();
      updateChatbotState((prev) => ({ ...prev, isTranscribing: false, voiceTranscript: "" }));
    }
  }, [handleSend, updateChatbotState, getElapsedMs, onRecordCustomEvent]);

  // End stops the typed microphone and waits until what was dictated is in the log.
  const finishVoice = useCallback(async () => {
    captureLockedRef.current = true;
    if (chatbotStateRef.current.isListening) void handleStopListening();
    await voiceSettledRef.current;
  }, [chatbotStateRef, handleStopListening]);

  // A practice starts with an empty log and ignores answers still on their way from before.
  const beginTurnLog = useCallback(() => {
    epochRef.current += 1;
    turnLogRef.current = [];
    captureLockedRef.current = false;
    updateChatbotState((prev) => ({ ...prev, messages: [], isThinking: false, error: undefined, errorKind: undefined }));
  }, [updateChatbotState]);

  const unlockCapture = useCallback(() => {
    captureLockedRef.current = false;
  }, []);

  // Ends the log: returns every typed turn of the practice and ignores any answer that arrives later.
  const collectTurns = useCallback(() => {
    epochRef.current += 1;
    const turns = turnLogRef.current;
    turnLogRef.current = [];
    updateChatbotState((prev) => ({ ...prev, isThinking: false }));
    return turns;
  }, [updateChatbotState]);

  // The turns so far without ending the log, for the interview draft.
  const peekTurns = useCallback(() => turnLogRef.current, []);

  // An interrupted interview's turns go back into the log and the panel, so the chat reads as it did and the interviewer keeps its context.
  const restoreTurns = useCallback(
    (turns: ChatbotMessage[]) => {
      turnLogRef.current = turns;
      updateChatbotState((prev) => ({ ...prev, messages: turns }));
    },
    [updateChatbotState],
  );

  const clearMessages = useCallback(() => {
    updateChatbotState((prev) => ({ ...prev, messages: [], error: undefined, errorKind: undefined }));
  }, [updateChatbotState]);

  const toggleOpen = useCallback(() => {
    updateChatbotState((prev) => ({ ...prev, isOpen: !prev.isOpen }));
  }, [updateChatbotState]);

  const openChat = useCallback(() => {
    updateChatbotState((prev) => ({ ...prev, isOpen: true }));
  }, [updateChatbotState]);

  const setQuestion = useCallback((full: string, short: string) => {
    updateChatbotState((prev) => ({ ...prev, interviewQuestion: short, interviewQuestionFull: full }));
  }, [updateChatbotState]);

  return {
    chatbotState,
    handleSend,
    handleStartListening,
    handleStopListening,
    toggleOpen,
    openChat,
    setQuestion,
    clearMessages,
    finishVoice,
    unlockCapture,
    beginTurnLog,
    collectTurns,
    peekTurns,
    restoreTurns,
    usingChatgptPlan: settings.typedInterviewProvider === "chatgpt-plan",
  };
}
