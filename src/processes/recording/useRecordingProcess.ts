import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatbotState } from "../../entities/chatbot";
import type { JudgeReport } from "../../features/judge";
import { runJudge, type JudgeStatus } from "../../features/judge";
import { Recorder } from "../../features/recorder";
import {
  loadRecording,
  saveAudioBlob,
  saveRecording,
  saveExistingRecording,
} from "../../features/recorder";
import type { RecordingSession } from "../../features/recorder";
import type { TranscriptionStatus } from "../../features/recorder";
import { runTranscription } from "../../features/recorder";
import { persistTranscription } from "../../features/recorder";
import { loadAudioBlob } from "../../features/recorder";
import type { ExcalidrawElementData } from "../../shared/types";
import type { InterviewMeta } from "../../entities/interview";
import type { InterviewDraft } from "../../features/interviews/model/draft";

type SceneState = {
  elements: readonly ExcalidrawElementData[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
};

type RecordingProcessOptions = {
  openRouterApiKey: string;
  smartModel: string;
  geminiApiKey: string;
  audioModel: string;
  enableAudioRecording: boolean;
  enableAudioTranscription: boolean;
  chatbotStateRef: React.MutableRefObject<ChatbotState>;
  refreshRecordings: (canvasId?: string) => Promise<unknown>;
  setSelectedRecording: (session: RecordingSession | undefined | ((prev: RecordingSession | undefined) => RecordingSession | undefined)) => void;
};

export function useRecordingProcess(options: RecordingProcessOptions) {
  const {
    openRouterApiKey,
    smartModel,
    geminiApiKey,
    audioModel,
    enableAudioRecording,
    enableAudioTranscription,
    chatbotStateRef,
    refreshRecordings,
    setSelectedRecording,
  } = options;

  const recorderRef = useRef(new Recorder());
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  // Audio capture is fixed when a recording starts; the setting can change while it runs.
  const [audioAtStart, setAudioAtStart] = useState(false);
  // A Speak session pauses the microphone recording so the two never capture each other.
  const [audioSuspended, setAudioSuspended] = useState(false);
  const [interviewRecording, setInterviewRecording] = useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [startedAtMs, setStartedAtMs] = useState<number>();
  const [lastSession, setLastSession] = useState<RecordingSession>();
  const [transcriptionStatus, setTranscriptionStatus] = useState<TranscriptionStatus>({ state: "idle" });
  const [judgeStatus, setJudgeStatus] = useState<JudgeStatus>({ state: "idle" });
  const [judgeReport, setJudgeReport] = useState<JudgeReport>();
  const [showJudgeReport, setShowJudgeReport] = useState(false);

  useEffect(() => {
    if (!isRecording) {
      return undefined;
    }

    const interval = window.setInterval(() => {
      const startedAtMs = recorderRef.current.startedAtMs;
      if (startedAtMs) {
        setDurationMs(Date.now() - startedAtMs - recorderRef.current.totalPausedMs);
      }
    }, 250);

    return () => window.clearInterval(interval);
  }, [isRecording]);

  // An interview passes its own question (chat state may not have settled yet) and decides about audio:
  // Speak interviews keep captions only, so they never start an audio recording.
  const startRecording = useCallback(
    async (
      canvasId: string,
      canvasName: string,
      scene: SceneState,
      interview?: { meta: InterviewMeta; audio: boolean },
    ) => {
      const audio = interview ? interview.audio && enableAudioRecording : enableAudioRecording;
      await recorderRef.current.start(
        canvasId,
        canvasName,
        scene,
        audio,
        interview?.meta.question ?? (chatbotStateRef.current.interviewQuestionFull || undefined),
        interview?.meta,
      );
      setIsRecording(true);
      setAudioAtStart(audio);
      setAudioSuspended(false);
      setInterviewRecording(interview !== undefined);
      setIsPaused(false);
      setDurationMs(0);
      setStartedAtMs(recorderRef.current.startedAtMs);
      setLastSession(undefined);
    },
    [enableAudioRecording, chatbotStateRef],
  );

  // An interrupted interview continues from its draft: the clock, events and earlier audio carry over.
  const restoreInterview = useCallback(
    async (draft: InterviewDraft, scene: SceneState, priorAudio: Blob | null, listen: boolean) => {
      const audio = listen && draft.interview.mode === "typed" && enableAudioRecording;
      await recorderRef.current.restoreInterview(draft, scene, priorAudio, audio);
      setIsRecording(true);
      setAudioAtStart(audio || priorAudio !== null);
      setAudioSuspended(false);
      setInterviewRecording(true);
      setIsPaused(false);
      setDurationMs(draft.elapsedMs);
      setStartedAtMs(recorderRef.current.startedAtMs);
      setLastSession(undefined);
    },
    [enableAudioRecording],
  );

  const getSessionId = useCallback(() => recorderRef.current.sessionId, []);
  const draftSnapshot = useCallback(
    (parts: Parameters<Recorder["draftSnapshot"]>[0]) => recorderRef.current.draftSnapshot(parts),
    [],
  );
  const takePendingAudio = useCallback(() => recorderRef.current.takePendingAudio(), []);
  const requeueAudio = useCallback((taken: ReturnType<Recorder["takePendingAudio"]>) => recorderRef.current.requeueAudio(taken), []);

  const pauseRecording = useCallback(() => {
    recorderRef.current.pause();
    setIsPaused(true);
  }, []);

  const suspendAudio = useCallback(() => {
    recorderRef.current.suspendAudio();
    setAudioSuspended(true);
  }, []);

  const resumeAudio = useCallback(() => {
    recorderRef.current.resumeAudio();
    setAudioSuspended(false);
  }, []);

  const resumeRecording = useCallback(() => {
    recorderRef.current.resume();
    setIsPaused(false);
  }, []);

  // An interview passes its transcript as extras so one save holds everything, and waits for audio transcription
  // so the feedback sees the candidate's recorded words. If the first save throws, the recorder still holds the
  // interview, so calling stop again retries it; everything after the save is best effort and never loses the interview.
  const stopRecording = useCallback(
    async (
      scene: SceneState,
      options?: {
        extras?: Partial<RecordingSession>;
        awaitTranscription?: boolean;
        onNotice?: (message: string) => void;
        // Runs once the recording and its audio are on disk, before transcription starts.
        onSaved?: (session: RecordingSession) => Promise<void>;
      },
    ) => {
      const session = await recorderRef.current.stop(scene, options?.extras);
      setIsRecording(false);
      setInterviewRecording(false);
      setAudioSuspended(false);
      setIsPaused(false);
      setDurationMs(0);
      setStartedAtMs(undefined);
      if (session) {
        if (!session.interview && chatbotStateRef.current.messages.length > 0) {
          session.chatHistory = chatbotStateRef.current.messages;
          await saveRecording(session.canvasId, session);
        }
        setLastSession(session);
        if (session.audioBlob) {
          try {
            await saveAudioBlob(session.canvasId, session.sessionId, session.audioBlob);
          } catch (err) {
            if (!session.interview) throw err;
            console.error("Saving the interview audio failed:", err);
            options?.onNotice?.("The interview is saved, but its audio could not be saved, so feedback uses the chat and captions only.");
            session.audioBlob = undefined;
            // The file written at Stop says it has audio; correct it so nothing later looks for a file that is not there.
            session.hasAudio = false;
            await saveExistingRecording(session.canvasId, session).catch((e) => console.error("Marking the interview as having no audio failed:", e));
          }
        }
        await options?.onSaved?.(session);
        let transcribing: Promise<RecordingSession> | undefined;
        if (session.audioBlob && geminiApiKey && (!session.interview || enableAudioTranscription)) {
          transcribing = runTranscription(
            geminiApiKey,
            audioModel,
            session.audioBlob,
            session.sessionId,
            setTranscriptionStatus,
          )
            .then(
              async (segments) => {
                let updated: RecordingSession;
                try {
                  updated = await persistTranscription(session.canvasId, session.sessionId, segments);
                } catch (err) {
                  console.error("Saving the transcription failed:", err);
                  if (session.interview) {
                    options?.onNotice?.("The interview is saved, but its transcription could not be saved, so feedback uses the chat and captions only.");
                  }
                  return session;
                }
                setLastSession((prev) => (prev?.sessionId === session.sessionId ? updated : prev));
                setSelectedRecording((prev) => (prev?.sessionId === session.sessionId ? updated : prev));
                await refreshRecordings(session.canvasId).catch((err) => console.error("Refreshing recordings failed:", err));
                return updated;
              },
              (err) => {
                console.error("Transcription failed:", err);
                if (session.interview) {
                  options?.onNotice?.("The interview is saved, but its audio could not be transcribed, so feedback uses the chat and captions only.");
                }
                return session;
              },
            );
        }
        await refreshRecordings(session.canvasId).catch((err) => {
          if (!session.interview) throw err;
          console.error("Refreshing recordings failed:", err);
        });
        if (options?.awaitTranscription && transcribing) {
          return transcribing;
        }
      }
      return session;
    },
    [chatbotStateRef, geminiApiKey, audioModel, enableAudioTranscription, refreshRecordings, setSelectedRecording],
  );

  const runJudgeEvaluation = useCallback(
    async (session: RecordingSession) => {
      if (!openRouterApiKey) return;
      try {
        const report = await runJudge(
          openRouterApiKey,
          smartModel,
          session,
          setJudgeStatus,
        );
        await window.recordingAPI.saveJudge(session.canvasId, session.sessionId, report);
        setJudgeReport(report);
        setShowJudgeReport(true);
      } catch {
        // error status already set by runJudge
      }
    },
    [openRouterApiKey, smartModel],
  );

  const retryTranscription = useCallback(
    async (session: RecordingSession) => {
      if (!session.hasAudio) return;
      if (!geminiApiKey) {
        setTranscriptionStatus({
          state: "error",
          sessionId: session.sessionId,
          error: "Gemini API key is required for audio transcription. Please configure it in Settings.",
        });
        return;
      }
      const blob = await loadAudioBlob(session.canvasId, session.sessionId, session.audioMimeType);
      if (!blob) {
        setTranscriptionStatus({
          state: "error",
          sessionId: session.sessionId,
          error: "Audio file could not be found for this session.",
        });
        return;
      }
      try {
        const segments = await runTranscription(
          geminiApiKey,
          audioModel,
          blob,
          session.sessionId,
          setTranscriptionStatus,
        );
        const updated = await persistTranscription(session.canvasId, session.sessionId, segments);
        await refreshRecordings(session.canvasId);
        setLastSession((prev) =>
          prev?.sessionId === session.sessionId ? updated : prev,
        );
        setSelectedRecording((prev) =>
          prev?.sessionId === session.sessionId ? updated : prev,
        );
      } catch (err) {
        console.error("Transcription retry failed:", err);
        setTranscriptionStatus({
          state: "error",
          sessionId: session.sessionId,
          error: err instanceof Error ? err.message : "Failed to save transcription",
        });
      }
    },
    [geminiApiKey, audioModel, refreshRecordings, setSelectedRecording, setTranscriptionStatus, setLastSession],
  );

  const recordChange = useCallback((scene: SceneState) => {
    recorderRef.current.recordChange(scene);
  }, []);

  const recordCustomEvent = useCallback((action: Parameters<Recorder["recordCustomEvent"]>[0], summary: string) => {
    recorderRef.current.recordCustomEvent(action, summary);
  }, []);

  const getElapsedMs = useCallback(() => recorderRef.current.elapsedMs(), []);

  return {
    isRecording,
    recordingHasAudio: isRecording && audioAtStart && !audioSuspended,
    recordingIsInterview: interviewRecording,
    suspendAudio,
    resumeAudio,
    isPaused,
    durationMs,
    startedAtMs,
    lastSession,
    setLastSession,
    transcriptionStatus,
    judgeStatus,
    judgeReport,
    setJudgeReport,
    showJudgeReport,
    setShowJudgeReport,
    startRecording,
    restoreInterview,
    getSessionId,
    draftSnapshot,
    takePendingAudio,
    requeueAudio,
    pauseRecording,
    resumeRecording,
    stopRecording,
    runJudgeEvaluation,
    retryTranscription,
    recordChange,
    recordCustomEvent,
    getElapsedMs,
  };
}
