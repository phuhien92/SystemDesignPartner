import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatbotState } from "../../entities/chatbot";
import type { InterviewLevel, InterviewMeta, InterviewMode, InterviewSummary } from "../../entities/interview";
import type { InterviewDraft, InterviewDraftSummary } from "../../features/interviews/model/draft";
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
    restoreInterview: (draft: InterviewDraft, scene: SceneState, priorAudio: Blob | null, listen: boolean) => Promise<void>;
    getSessionId: () => string | undefined;
    draftSnapshot: (parts: { messages: ChatbotMessage[]; captions: SpeakCaption[] }) => InterviewDraft | undefined;
    takePendingAudio: () => { blobs: Blob[]; atMs: number; previousSavedMs: number };
    requeueAudio: (taken: { blobs: Blob[]; atMs: number; previousSavedMs: number }) => void;
    stopRecording: (
      scene: SceneState,
      options?: {
        extras?: Partial<RecordingSession>;
        awaitTranscription?: boolean;
        onNotice?: (message: string) => void;
        onSaved?: (session: RecordingSession) => Promise<void>;
      },
    ) => Promise<RecordingSession | undefined>;
  };
  chat: {
    setQuestion: (full: string, short: string) => void;
    beginTurnLog: () => void;
    collectTurns: () => ChatbotMessage[];
    peekTurns: () => ChatbotMessage[];
    restoreTurns: (turns: ChatbotMessage[]) => void;
    finishVoice: () => Promise<void>;
    unlockCapture: () => void;
    openChat: () => void;
  };
  live: {
    end: () => void;
    beginCaptionLog: () => void;
    collectCaptions: () => SpeakCaption[];
    peekCaptions: () => SpeakCaption[];
    restoreCaptions: (captions: SpeakCaption[]) => void;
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
  const [active, setActive] = useState<{ canvasId: string; sessionId?: string; meta: InterviewMeta }>();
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
  // Interviews that were running when the app closed, kept as drafts so they can be resumed.
  const [drafts, setDrafts] = useState<InterviewDraftSummary[]>([]);
  const [draftsUnreadable, setDraftsUnreadable] = useState(0);
  // Draft saves take turns; once End begins the draft is frozen as it stood, because End empties the chat and caption logs it reads.
  const draftSaves = useRef<Promise<void>>(Promise.resolve());
  const draftFrozen = useRef(false);
  const draftHadAudio = useRef(false);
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

  const refreshDrafts = useCallback(async () => {
    try {
      const result = await window.interviewDraftAPI.list();
      setDrafts(result.drafts);
      setDraftsUnreadable(result.unreadable);
    } catch (e) {
      console.error("Looking for interrupted interviews failed:", e);
    }
  }, []);

  useEffect(() => {
    if (screen === "dashboard") {
      void refreshInterviews();
      void refreshDrafts();
    }
  }, [screen, refreshInterviews, refreshDrafts]);

  // Writes what the running interview holds so far: new audio first, then the draft, so the draft never claims audio the file lacks.
  const writeDraft = useCallback((): Promise<void> => {
    const run = async () => {
      if (draftFrozen.current) return;
      const o = optionsRef.current;
      const taken = o.recording.takePendingAudio();
      const draft = o.recording.draftSnapshot({ messages: o.chat.peekTurns(), captions: o.live.peekCaptions() });
      if (!draft) {
        o.recording.requeueAudio(taken);
        return;
      }
      try {
        if (taken.blobs.length > 0) {
          await window.interviewDraftAPI.appendAudio(draft.canvasId, draft.sessionId, await new Blob(taken.blobs).arrayBuffer());
          draftHadAudio.current = true;
        }
      } catch (e) {
        o.recording.requeueAudio(taken);
        console.error("Saving the interview audio draft failed:", e);
        return;
      }
      try {
        await window.interviewDraftAPI.save(draft.canvasId, draft);
      } catch (e) {
        console.error("Saving the interview draft failed:", e);
      }
    };
    draftSaves.current = draftSaves.current.then(run, run);
    return draftSaves.current;
  }, []);

  // While an interview runs, its draft is saved every two seconds. The write tried when the window is hidden or closing does not reliably land, so a close keeps the last two-second save.
  const activeSessionId = active?.sessionId;
  useEffect(() => {
    if (!activeSessionId) return undefined;
    void writeDraft();
    const timer = window.setInterval(() => void writeDraft(), 2000);
    const flush = () => void writeDraft();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeSessionId, writeDraft]);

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
      draftFrozen.current = false;
      draftHadAudio.current = false;
      setActive({ canvasId: canvas.id, sessionId: o.recording.getSessionId(), meta });
      setSpeakRequested(request.mode === "speak");
      setScreen("editor");
    } catch (e) {
      o.onError(e instanceof Error ? e.message : "The practice could not be started.");
    } finally {
      setStarting(false);
    }
  }, []);

  // An interrupted interview continues where it stopped: board, chat, captions, clock and earlier audio come back from its draft.
  // With listen false (Get feedback) the microphone stays closed and nothing new is recorded.
  const restoreInterrupted = useCallback(
    async (row: Pick<InterviewDraftSummary, "canvasId" | "sessionId">, listen: boolean): Promise<{ canvasId: string; sessionId: string } | undefined> => {
      const o = optionsRef.current;
      if (active || starting) return undefined;
      setStarting(true);
      try {
        const { draft, audio } = await window.interviewDraftAPI.load(row.canvasId, row.sessionId);
        await o.flushSave();
        await o.openCanvas(draft.canvasId);
        o.chat.beginTurnLog();
        o.live.beginCaptionLog();
        pendingTranscript.current = undefined;
        o.chat.setQuestion(draft.interview.question, draft.interview.questionTitle);
        o.chat.restoreTurns(draft.messages);
        o.live.restoreCaptions(draft.captions);
        o.chat.openChat();
        await o.recording.restoreInterview(draft, o.sceneRef.current, audio ? new Blob([audio], { type: draft.audio?.mimeType }) : null, listen);
        draftFrozen.current = false;
          draftHadAudio.current = audio !== null;
        setActive({ canvasId: draft.canvasId, sessionId: draft.sessionId, meta: draft.interview });
        setSpeakRequested(false);
        return { canvasId: draft.canvasId, sessionId: draft.sessionId };
      } catch (e) {
        o.onError(`The interrupted interview could not be resumed: ${e instanceof Error ? e.message : "its draft could not be read"}. Your saved files are untouched.`);
        return undefined;
      } finally {
        setStarting(false);
      }
    },
    [active, starting],
  );

  const resumeInterview = useCallback(
    async (row: Pick<InterviewDraftSummary, "canvasId" | "sessionId">) => {
      if (await restoreInterrupted(row, true)) setScreen("editor");
    },
    [restoreInterrupted],
  );

  const discardDraft = useCallback(
    async (row: Pick<InterviewDraftSummary, "canvasId" | "sessionId">) => {
      try {
        await window.interviewDraftAPI.discard(row.canvasId, row.sessionId);
      } catch (e) {
        optionsRef.current.onError(`The interrupted interview could not be discarded: ${e instanceof Error ? e.message : "its files could not be removed"}.`);
      }
      await refreshDrafts();
    },
    [refreshDrafts],
  );

  const finishInterview = useCallback(async (current: { canvasId: string; sessionId?: string }): Promise<boolean> => {
    const o = optionsRef.current;
    if (ending) return false;
    setEnding(true);
    o.onClosingChange(true);
    try {
      // One last draft, then none: End empties the logs the draft reads, and a failed save leaves this one to resume from.
      await writeDraft();
      draftFrozen.current = true;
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
          // The recording and its audio are on disk, so the draft has done its job; transcription can take minutes and must not keep it.
          // If the audio file could not be written, the draft's copy is the only one left, so it stays.
          onSaved: async (saved) => {
            const audioLost = draftHadAudio.current && saved.hasAudio === false;
            if (current.sessionId && !audioLost) {
              await window.interviewDraftAPI.discard(current.canvasId, current.sessionId).catch((e) => console.error("Removing the interview draft failed:", e));
            }
          },
        });
      } catch (e) {
        // The recorder still holds the interview, so pressing End again retries the save.
        o.onError(`The interview is not saved yet: ${e instanceof Error ? e.message : "the file could not be written"}. Press End to try again.`);
        return false;
      }
      setActive(undefined);
      setSpeakRequested(false);
      pendingTranscript.current = undefined;
      o.chat.unlockCapture();
      o.onClosingChange(false);
      if (!session) {
        o.onError("The interview could not be saved.");
        return false;
      }
      selectedRef.current = keyOf(session.canvasId, session.sessionId);
      setScreen("feedback");
      // The interview is saved, so End is finished; the Judge call runs on its own and never holds up the next practice.
      void writeFeedback(session);
      return true;
    } catch (e) {
      o.onError(e instanceof Error ? e.message : "The interview could not be saved.");
      return false;
    } finally {
      setEnding(false);
    }
  }, [ending, writeFeedback, writeDraft]);

  const endInterview = useCallback(async () => {
    if (active) await finishInterview(active);
  }, [active, finishInterview]);

  // Ends an interrupted interview without resuming it: it is restored with the microphone closed, saved and scored as End would.
  const getFeedbackForDraft = useCallback(
    async (row: Pick<InterviewDraftSummary, "canvasId" | "sessionId">) => {
      const restored = await restoreInterrupted(row, false);
      if (!restored) return;
      // The editor shows End's "Saving and writing feedback" state, so the wait for the save is visible and a failed save can be retried there.
      setScreen("editor");
      await finishInterview(restored);
    },
    [restoreInterrupted, finishInterview],
  );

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
    drafts: drafts.filter((d) => d.sessionId !== active?.sessionId),
    draftsUnreadable,
    resumeInterview,
    getFeedbackForDraft,
    discardDraft,
    feedback,
    startInterview,
    endInterview,
    openFeedback,
    retryFeedback,
  };
}
