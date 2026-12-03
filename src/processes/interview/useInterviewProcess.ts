import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatbotState } from "../../entities/chatbot";
import type { InterviewLevel, InterviewMeta, InterviewMode, InterviewSummary } from "../../entities/interview";
import type { JudgeReport, RecordingSession } from "../../entities/recording";
import { createCanvas, saveCanvas, serializeCanvas } from "../../features/canvas";
import type { CanvasTheme } from "../../features/canvas";
import { runJudge } from "../../features/judge";
import type { ChatbotMessage } from "../../entities/chatbot";
import { assertDisplayableFeedback } from "../../features/interviews/model/feedback";
import type { TranscriptTurn } from "../../entities/interview";
import { assembleTranscript, type SpeakCaption } from "../../features/interviews/model/transcript";
import type { SceneState } from "../canvas/useCanvasProcess";

export type Screen = "dashboard" | "editor" | "feedback" | "replay";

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
  placeQuestion: (canvasId: string, text: string) => Promise<void>;
  recording: {
    startRecording: (
      canvasId: string,
      canvasName: string,
      scene: SceneState,
      interview?: { meta: InterviewMeta; audio: boolean },
    ) => Promise<void>;
    stopRecording: (
      scene: SceneState,
      options?: { extras?: Partial<RecordingSession>; awaitTranscription?: boolean; onNotice?: (message: string) => void },
    ) => Promise<RecordingSession | undefined>;
  };
  chat: {
    setQuestion: (full: string, short: string) => void;
    beginTurnLog: () => void;
    collectTurns: () => ChatbotMessage[];
    finishVoice: () => Promise<void>;
    unlockCapture: () => void;
    openChat: () => void;
  };
  live: {
    end: () => void;
    beginCaptionLog: () => void;
    collectCaptions: () => SpeakCaption[];
  };
  onError: (message: string) => void;
  // True from End until the interview is saved, including while a failed save waits for a retry.
  onClosingChange: (closing: boolean) => void;
};

export function useInterviewProcess(options: Options) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [screen, setScreen] = useState<Screen>("dashboard");
  // Where on the session clock the replay opens; a feedback moment sets it.
  const [replayAtMs, setReplayAtMs] = useState(0);
  const [active, setActive] = useState<{ canvasId: string; meta: InterviewMeta }>();
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  // Set when a Speak interview begins; the panel asks consent once its question has settled.
  const [speakRequested, setSpeakRequested] = useState(false);
  const [interviews, setInterviews] = useState<InterviewSummary[]>([]);
  const [listState, setListState] = useState<
    { status: "loading" } | { status: "ready"; unreadable: number } | { status: "error"; error: string }
  >({
    status: "loading",
  });
  const [feedback, setFeedback] = useState<FeedbackView>();
  // Results belong to the interview they were asked for: only the selected one may change what the page shows,
  // and one interview never has two Judge calls running.
  const selectedRef = useRef<string>();
  const judging = useRef(new Map<string, Promise<void>>());
  // Kept from the first End so a retry after a failed save still has the transcript.
  const pendingTranscript = useRef<TranscriptTurn[]>();
  // Counts every change a Judge call makes to what the page shows, so a row load that started earlier cannot overwrite it.
  const judgeChanges = useRef(new Map<string, number>());
  const scanId = useRef(0);
  const keyOf = (canvasId: string, sessionId: string) => `${canvasId}/${sessionId}`;
  const show = useCallback((view: FeedbackView) => {
    if (selectedRef.current === keyOf(view.canvasId, view.sessionId)) setFeedback(view);
  }, []);

  const refreshInterviews = useCallback(async () => {
    const scan = ++scanId.current;
    setListState({ status: "loading" });
    try {
      const result = await window.interviewAPI.list();
      if (scan !== scanId.current) return;
      setInterviews(result.interviews);
      setListState({ status: "ready", unreadable: result.unreadable });
    } catch (e) {
      if (scan !== scanId.current) return;
      setListState({ status: "error", error: e instanceof Error ? e.message : "The saved interviews could not be read." });
    }
  }, []);

  useEffect(() => {
    if (screen === "dashboard") void refreshInterviews();
  }, [screen, refreshInterviews]);

  const bumpChanges = (key: string) => judgeChanges.current.set(key, (judgeChanges.current.get(key) ?? 0) + 1);

  const writeFeedback = useCallback(
    (session: RecordingSession): Promise<void> => {
      const key = keyOf(session.canvasId, session.sessionId);
      const running = judging.current.get(key);
      if (running) return running;
      const { enableJudge, openRouterApiKey, smartModel } = optionsRef.current;
      const base = { canvasId: session.canvasId, sessionId: session.sessionId, session };
      if (!enableJudge) {
        show({ ...base, status: "off" });
        return Promise.resolve();
      }
      if (!openRouterApiKey) {
        show({
          ...base,
          status: "error",
          error: "Feedback needs an OpenRouter API key. Add one in Settings, then try again.",
        });
        return Promise.resolve();
      }
      show({ ...base, status: "writing" });
      const run = (async () => {
        try {
          const report = await runJudge(openRouterApiKey, smartModel, session, () => undefined);
          await window.recordingAPI.saveJudge(session.canvasId, session.sessionId, report);
          bumpChanges(key);
          show({ ...base, status: "ready", report });
          void refreshInterviews();
        } catch (e) {
          bumpChanges(key);
          show({
            ...base,
            status: "error",
            error: `${e instanceof Error ? e.message : "The Judge model did not answer."} Your interview is saved; try again.`,
          });
        } finally {
          judging.current.delete(key);
        }
      })();
      judging.current.set(key, run);
      return run;
    },
    [show, refreshInterviews],
  );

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
      // The board draws white in both themes: dark mode inverts it, as it does for every new canvas.
      await saveCanvas(canvas.id, serializeCanvas([], { theme: o.theme, viewBackgroundColor: "#ffffff" }, {}));
      await o.openCanvas(canvas.id);
      await o.placeQuestion(canvas.id, request.question);
      o.chat.beginTurnLog();
      o.live.beginCaptionLog();
      pendingTranscript.current = undefined;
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
    o.onClosingChange(true);
    try {
      if (!pendingTranscript.current) {
        o.live.end();
        await o.chat.finishVoice();
        pendingTranscript.current = assembleTranscript(o.chat.collectTurns(), o.live.collectCaptions());
      }
      let session: RecordingSession | undefined;
      try {
        session = await o.recording.stopRecording(o.sceneRef.current, {
          extras: { transcript: pendingTranscript.current },
          awaitTranscription: true,
          onNotice: o.onError,
        });
      } catch (e) {
        // The recorder still holds the interview, so pressing End again retries the save.
        o.onError(`The interview is not saved yet: ${e instanceof Error ? e.message : "the file could not be written"}. Press End to try again.`);
        return;
      }
      setActive(undefined);
      setSpeakRequested(false);
      pendingTranscript.current = undefined;
      o.chat.unlockCapture();
      o.onClosingChange(false);
      if (!session) {
        o.onError("The interview could not be saved.");
        return;
      }
      selectedRef.current = keyOf(session.canvasId, session.sessionId);
      setScreen("feedback");
      // The interview is saved, so End is finished; the Judge call runs on its own and never holds up the next practice.
      void writeFeedback(session);
    } catch (e) {
      o.onError(e instanceof Error ? e.message : "The interview could not be saved.");
    } finally {
      setEnding(false);
    }
  }, [active, ending, writeFeedback]);

  const openFeedback = useCallback(
    async (row: Pick<InterviewSummary, "canvasId" | "sessionId">) => {
      const key = keyOf(row.canvasId, row.sessionId);
      selectedRef.current = key;
      const changesAtStart = judgeChanges.current.get(key) ?? 0;
      setScreen("feedback");
      setFeedback({ canvasId: row.canvasId, sessionId: row.sessionId, status: "writing" });
      try {
        const [session, report] = await Promise.all([
          window.recordingAPI.load(row.canvasId, row.sessionId),
          window.recordingAPI.loadJudge(row.canvasId, row.sessionId),
        ]);
        // A Judge call for this interview is still running: its result will replace this view when it lands.
        if (judging.current.has(key) || (judgeChanges.current.get(key) ?? 0) !== changesAtStart) return;
        if (report) assertDisplayableFeedback(report, { sessionId: row.sessionId, level: session.interview?.level as InterviewLevel });
        show({
          canvasId: row.canvasId,
          sessionId: row.sessionId,
          session,
          ...(report ? { status: "ready" as const, report } : { status: "missing" as const }),
        });
      } catch (e) {
        show({
          canvasId: row.canvasId,
          sessionId: row.sessionId,
          status: "error",
          error: `The saved interview could not be opened (${e instanceof Error ? e.message : "unknown error"}).`,
        });
      }
    },
    [show],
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
    replayAtMs,
    openReplay: (atMs: number) => {
      setReplayAtMs(atMs);
      setScreen("replay");
    },
    setScreen: (next: Screen) => {
      // The replay is opened from a feedback page and returns to it, so the selection stays for both.
      if (next !== "feedback" && next !== "replay") selectedRef.current = undefined;
      setScreen(next);
    },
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
