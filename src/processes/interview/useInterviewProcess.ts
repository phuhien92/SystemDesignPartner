import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatbotState } from "../../entities/chatbot";
import type { InterviewLevel, InterviewMeta, InterviewMode, InterviewSummary } from "../../entities/interview";
import type { JudgeReport, RecordingSession } from "../../entities/recording";
import { createCanvas, saveCanvas, serializeCanvas, createTextElement } from "../../features/canvas";
import type { CanvasTheme } from "../../features/canvas";
import { runJudge } from "../../features/judge";
import { assembleTranscript, type SpeakCaption } from "../../features/interviews/model/transcript";
import type { SceneState } from "../canvas/useCanvasProcess";

export type Screen = "dashboard" | "editor" | "feedback";

export type FeedbackView = {
  canvasId: string;
  sessionId: string;
  // missing: the interview was saved but no feedback exists (Judge was off, or an earlier attempt failed before saving).
  status: "writing" | "ready" | "error" | "off" | "missing";
  session?: RecordingSession;
  report?: JudgeReport;
  error?: string;
};

export type StartRequest = { question: string; title: string; level: InterviewLevel; mode: InterviewMode };

type Options = {
  openRouterApiKey: string;
  smartModel: string;
  enableJudge: boolean;
  chatbotStateRef: React.MutableRefObject<ChatbotState>;
  theme: CanvasTheme;
  sceneRef: React.MutableRefObject<SceneState>;
  flushSave: () => Promise<void>;
  openCanvas: (canvasId: string) => Promise<void>;
  recording: {
    startRecording: (
      canvasId: string,
      canvasName: string,
      scene: SceneState,
      interview?: { meta: InterviewMeta; audio: boolean },
    ) => Promise<void>;
    stopRecording: (
      scene: SceneState,
      options?: { extras?: Partial<RecordingSession>; awaitTranscription?: boolean },
    ) => Promise<RecordingSession | undefined>;
  };
  chat: {
    setQuestion: (full: string, short: string) => void;
    clearMessages: () => void;
    openChat: () => void;
  };
  live: {
    end: () => void;
    collectCaptions: () => SpeakCaption[];
  };
  onError: (message: string) => void;
};

export function useInterviewProcess(options: Options) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [screen, setScreen] = useState<Screen>("dashboard");
  const [active, setActive] = useState<{ canvasId: string; meta: InterviewMeta }>();
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  // Set when a Speak interview begins; the panel asks consent once its question has settled.
  const [speakRequested, setSpeakRequested] = useState(false);
  const [interviews, setInterviews] = useState<InterviewSummary[]>([]);
  const [listState, setListState] = useState<{ status: "loading" } | { status: "ready" } | { status: "error"; error: string }>({
    status: "loading",
  });
  const [feedback, setFeedback] = useState<FeedbackView>();

  const refreshInterviews = useCallback(async () => {
    setListState({ status: "loading" });
    try {
      setInterviews(await window.interviewAPI.list());
      setListState({ status: "ready" });
    } catch (e) {
      setListState({ status: "error", error: e instanceof Error ? e.message : "The saved interviews could not be read." });
    }
  }, []);

  useEffect(() => {
    if (screen === "dashboard") void refreshInterviews();
  }, [screen, refreshInterviews]);

  const writeFeedback = useCallback(async (session: RecordingSession) => {
    const { enableJudge, openRouterApiKey, smartModel } = optionsRef.current;
    const base = { canvasId: session.canvasId, sessionId: session.sessionId, session };
    if (!enableJudge) {
      setFeedback({ ...base, status: "off" });
      return;
    }
    if (!openRouterApiKey) {
      setFeedback({
        ...base,
        status: "error",
        error: "Feedback needs an OpenRouter API key. Add one in Settings, then try again.",
      });
      return;
    }
    setFeedback({ ...base, status: "writing" });
    try {
      const report = await runJudge(openRouterApiKey, smartModel, session, () => undefined);
      await window.recordingAPI.saveJudge(session.canvasId, session.sessionId, report);
      setFeedback({ ...base, status: "ready", report });
    } catch (e) {
      setFeedback({
        ...base,
        status: "error",
        error: `${e instanceof Error ? e.message : "The Judge model did not answer."} Your interview is saved; try again.`,
      });
    }
  }, []);

  const startInterview = useCallback(async (request: StartRequest) => {
    const o = optionsRef.current;
    setStarting(true);
    try {
      const meta: InterviewMeta = {
        questionTitle: request.title,
        question: request.question,
        level: request.level,
        mode: request.mode,
      };
      const canvas = await createCanvas(request.title);
      await o.flushSave();
      const questionElement = createTextElement({ text: request.question, x: 100, y: 60, fontSize: 28, theme: o.theme });
      await saveCanvas(
        canvas.id,
        serializeCanvas([questionElement], { theme: o.theme, viewBackgroundColor: o.theme === "dark" ? "#121212" : "#ffffff" }, {}),
      );
      await o.openCanvas(canvas.id);
      o.chat.clearMessages();
      o.chat.setQuestion(request.question, request.title);
      o.chat.openChat();
      await o.recording.startRecording(canvas.id, canvas.name, o.sceneRef.current, {
        meta,
        audio: request.mode === "typed",
      });
      setActive({ canvasId: canvas.id, meta });
      setSpeakRequested(request.mode === "speak");
      setScreen("editor");
    } catch (e) {
      o.onError(e instanceof Error ? e.message : "The practice could not be started.");
    } finally {
      setStarting(false);
    }
  }, []);

  const endInterview = useCallback(async () => {
    const o = optionsRef.current;
    if (!active || ending) return;
    setEnding(true);
    try {
      o.live.end();
      const transcript = assembleTranscript(o.chatbotStateRef.current.messages, o.live.collectCaptions());
      const session = await o.recording.stopRecording(o.sceneRef.current, {
        extras: { transcript },
        awaitTranscription: true,
      });
      setActive(undefined);
      setSpeakRequested(false);
      if (!session) {
        o.onError("The interview could not be saved.");
        return;
      }
      setScreen("feedback");
      await writeFeedback(session);
    } catch (e) {
      o.onError(e instanceof Error ? e.message : "The interview could not be saved.");
    } finally {
      setEnding(false);
    }
  }, [active, ending, writeFeedback]);

  const openFeedback = useCallback(
    async (row: Pick<InterviewSummary, "canvasId" | "sessionId">) => {
      setScreen("feedback");
      setFeedback({ canvasId: row.canvasId, sessionId: row.sessionId, status: "writing" });
      try {
        const [session, report] = await Promise.all([
          window.recordingAPI.load(row.canvasId, row.sessionId),
          window.recordingAPI.loadJudge(row.canvasId, row.sessionId),
        ]);
        setFeedback({
          canvasId: row.canvasId,
          sessionId: row.sessionId,
          session,
          ...(report ? { status: "ready" as const, report } : { status: "missing" as const }),
        });
      } catch (e) {
        setFeedback({
          canvasId: row.canvasId,
          sessionId: row.sessionId,
          status: "error",
          error: `The saved interview could not be opened (${e instanceof Error ? e.message : "unknown error"}).`,
        });
      }
    },
    [],
  );

  const retryFeedback = useCallback(async () => {
    const current = feedback;
    if (!current) return;
    const session =
      current.session ?? (await window.recordingAPI.load(current.canvasId, current.sessionId).catch(() => undefined));
    if (!session) {
      await openFeedback(current);
      return;
    }
    await writeFeedback(session);
  }, [feedback, openFeedback, writeFeedback]);

  return {
    screen,
    setScreen,
    active,
    starting,
    ending,
    speakRequested,
    clearSpeakRequest: () => setSpeakRequested(false),
    interviews,
    listState,
    refreshInterviews,
    feedback,
    startInterview,
    endInterview,
    openFeedback,
    retryFeedback,
  };
}
