import { CaptureUpdateAction, Excalidraw, hashElementsVersion } from "@excalidraw/excalidraw";
import logoUrl from "../../../docs/logo-small.svg";
import { PanelLeftClose, PanelLeftOpen, Settings } from "lucide-react";
import {
  CaptureStrip,
  FeedbackPage,
  ReplayPage,
  InterviewBar,
  PracticeDashboard,
  sampleForNewUser,
  StartPracticeDialog,
} from "../../features/interviews";
import { createTextElement } from "../../features/canvas";
import { DEFAULT_QUESTION, domains, generateQuestion } from "../../features/questions";
import type { QuestionGenStatus } from "../../features/questions";
import { useCallback, useEffect, useRef, useState } from "react";
import { useInterviewProcess } from "../../processes/interview";
import { ChatbotPanel } from "../../widgets/ChatbotPanel";
import { ConfirmDialog } from "../../shared/components/ConfirmDialog";
import { JudgeReportDialog } from "../../features/judge";
import { NameDialog } from "../../shared/components/NameDialog";
import { QuestionDialog } from "../../features/questions";
import { RecordingDetail } from "../../features/recorder";
import { SettingsDialog } from "../../features/settings";
import { UpdateButton, useUpdates } from "../../features/updates";
import { appBuild, buildLabel, useWhatsNew, WhatsNewNote } from "../../features/whats-new";
import { TUTOR_DOCKED, TutorPanel, pageBesideTutor, useTutor, type TutorWindow } from "../../features/tutor";
import { Sidebar } from "../../widgets/Sidebar";
import { Toolbar } from "../../widgets/Toolbar";
import { Button } from "../../shared/components/ui/button";
import {
  listRecordings,
  loadRecording,
} from "../../features/recorder";
import type { RecordingSession, RecordingSummary } from "../../features/recorder";
import { useSettings } from "../../app/providers/SettingsProvider";
import { useToast } from "../../app/providers/ToastProvider";
import type { ChatbotState } from "../../entities/chatbot";
import { QUESTION_ELEMENT_ID } from "../../entities/interview";
import { useRecordingProcess } from "../../processes/recording";
import { useCanvasProcess } from "../../processes/canvas";
import { useChatbotProcess, useLiveInterview } from "../../processes/chatbot";
import type { ExcalidrawElementData } from "../../shared/types";

type ExcalidrawApi = {
  updateScene: (sceneData: Record<string, unknown>) => void;
  getSceneElements: () => readonly ExcalidrawElementData[];
};

const storageKey = "system-design-ai.sidebarCollapsed";

function initialCollapsed() {
  return localStorage.getItem(storageKey) === "true";
}

export function EditorPage() {
  const { settings, updateSettings } = useSettings();
  const { addToast } = useToast();
  const excalidrawApiRef = useRef<ExcalidrawApi>();
  const apiCanvasIdRef = useRef<string | undefined>(undefined);
  const chatbotStateRef = useRef<ChatbotState>({
    isOpen: false,
    interviewQuestion: "",
    interviewQuestionFull: "",
    messages: [],
    isThinking: false,
    isListening: false,
    isTranscribing: false,
    voiceTranscript: "",
  });

  const [recordings, setRecordings] = useState<RecordingSummary[]>([]);
  const [selectedRecording, setSelectedRecording] = useState<RecordingSession>();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(initialCollapsed);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [questionGenStatus, setQuestionGenStatus] = useState<QuestionGenStatus>({ state: "idle" });
  const [questionDialogOpen, setQuestionDialogOpen] = useState(false);

  const refreshRecordings = useCallback(async (canvasId?: string) => {
    const targetCanvasId = canvasId ?? canvas.activeCanvasIdRef.current;
    if (!targetCanvasId) {
      setRecordings([]);
      return [];
    }
    const nextRecordings = await listRecordings(targetCanvasId);
    setRecordings(nextRecordings);
    return nextRecordings;
  }, []);

  const recording = useRecordingProcess({
    openRouterApiKey: settings.openRouterApiKey,
    smartModel: settings.smartModel,
    geminiApiKey: settings.geminiApiKey,
    audioModel: settings.audioModel,
    enableAudioRecording: settings.enableAudioRecording,
    enableAudioTranscription: settings.enableAudioTranscription,
    chatbotStateRef,
    refreshRecordings,
    setSelectedRecording,
  });

  const canvas = useCanvasProcess({
    isRecording: recording.isRecording,
    stopRecording: recording.stopRecording,
  });

  const chatbot = useChatbotProcess({
    settings,
    chatbotStateRef,
    getElapsedMs: recording.getElapsedMs,
    onRecordCustomEvent: (action, summary) => {
      if (recording.isRecording) {
        recording.recordCustomEvent(action, summary);
      }
    },
  });

  const [practiceClosing, setPracticeClosing] = useState(false);
  const liveInterview = useLiveInterview({
    closingReason: practiceClosing ? "The interview is ending. Wait until it is saved." : undefined,
    provider: settings.liveProvider,
    onProviderChange: (liveProvider) => updateSettings({ liveProvider }),
    geminiKeySet: settings.geminiApiKey.trim() !== "",
    model: settings.realtimeModel,
    scope: `${canvas.activeCanvasId}:${settings.enableChatbot}`,
    // A practice hands the microphone to Speak by suspending its own audio recording (below), so it never blocks Speak.
    recordingWithAudio: recording.recordingHasAudio && !recording.recordingIsInterview,
    chatMicActive: chatbot.chatbotState.isListening || chatbot.chatbotState.isTranscribing,
    question: chatbot.chatbotState.interviewQuestionFull || chatbot.chatbotState.interviewQuestion,
    getElapsedMs: recording.getElapsedMs,
  });

  const activeCanvasIdRef = useRef<string | undefined>(undefined);
  activeCanvasIdRef.current = canvas.activeCanvasId;

  // Excalidraw measures text once, with whatever font is loaded then, and never again. The board loads its handwriting
  // font only after text first renders, so the question is added, the font awaited, and the question measured afresh.
  async function placeQuestion(canvasId: string, text: string) {
    for (let i = 0; i < 100 && apiCanvasIdRef.current !== canvasId; i++) await new Promise((r) => setTimeout(r, 50));
    const api = excalidrawApiRef.current;
    if (!api || apiCanvasIdRef.current !== canvasId) throw new Error("The board did not open.");
    const draft = createTextElement({ text, x: 100, y: 60, fontSize: 28, theme: canvas.activeTheme });
    api.updateScene({ elements: [...api.getSceneElements(), draft], captureUpdate: CaptureUpdateAction.NEVER });
    await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    await document.fonts.ready;
    const measured = { ...createTextElement({ text, x: 100, y: 60, fontSize: 28, theme: canvas.activeTheme }), id: QUESTION_ELEMENT_ID };
    api.updateScene({
      elements: [...api.getSceneElements().filter((el) => el.id !== draft.id), measured],
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    // NEVER keeps the question out of Undo; recording must also start from a scene that already holds it, or the
    // swap would be saved as the candidate's first drawing events.
    for (let i = 0; i < 100 && !canvas.sceneRef.current.elements.some((el) => el.id === measured.id); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    if (!canvas.sceneRef.current.elements.some((el) => el.id === measured.id)) throw new Error("The board did not show the question.");
  }

  const interview = useInterviewProcess({
    openRouterApiKey: settings.openRouterApiKey,
    smartModel: settings.smartModel,
    enableJudge: settings.enableJudge,
    chatbotStateRef,
    theme: canvas.activeTheme,
    sceneRef: canvas.sceneRef,
    flushSave: canvas.flushSave,
    openCanvas: canvas.openCanvas,
    placeQuestion,
    recording,
    chat: chatbot,
    live: liveInterview,
    onError: (message) => addToast({ title: "Interview", message, variant: "error" }),
    onClosingChange: setPracticeClosing,
  });
  const [startOpen, setStartOpen] = useState(false);
  const whatsNew = useWhatsNew();
  const updates = useUpdates();
  // The note lives on the dashboard, so asking for it from Help or Settings brings the dashboard forward.
  const showWhatsNew = useCallback(() => {
    void whatsNew.showAgain();
    interview.setScreen("dashboard");
  }, [whatsNew.showAgain, interview.setScreen]);

  // The tutor sits beside an interview's feedback and replay; its conversations outlive the panel while the app is open.
  const tutor = useTutor({ apiKey: settings.openRouterApiKey, model: settings.smartModel });
  const [tutorOpen, setTutorOpen] = useState(false);
  const [tutorWindow, setTutorWindow] = useState<TutorWindow>(TUTOR_DOCKED);
  const replayPositionRef = useRef<number | undefined>(undefined);
  const practiceLayerRef = useRef<HTMLDivElement>(null);
  const onInterviewPage = interview.screen === "feedback" || interview.screen === "replay";
  const tutorSession = onInterviewPage && interview.feedback?.session?.kind === "interview" ? interview.feedback.session : undefined;
  const tutorShown = tutorOpen && tutorSession !== undefined;
  const openTutor = tutorSession && !tutorShown ? () => setTutorOpen(true) : undefined;
  const pageUnderTutor = pageBesideTutor(tutorWindow);
  const practiceLayerClass = `practice-layer${tutorShown ? (pageUnderTutor.narrowed ? " has-tutor" : " has-tutor-bar") : ""}`;

  useEffect(() => {
    if (!onInterviewPage) {
      setTutorOpen(false);
      setTutorWindow(TUTOR_DOCKED);
    }
  }, [onInterviewPage]);

  useEffect(() => {
    if (practiceLayerRef.current) practiceLayerRef.current.inert = tutorShown && pageUnderTutor.inert;
  }, [tutorShown, pageUnderTutor.inert, interview.screen]);

  function closeTutor() {
    setTutorOpen(false);
    setTutorWindow(TUTOR_DOCKED);
    // The Tutor button comes back once the panel closes; focus returns to it.
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".tutor-toggle")?.focus());
  }

  // Typed audio and Speak never share the microphone: the practice's recording pauses while a Speak session is open
  // and resumes after it, on the same board and clock.
  const speakOpen = liveInterview.live.status !== "idle";
  const { suspendAudio, resumeAudio } = recording;
  useEffect(() => {
    if (!recording.isRecording || !recording.recordingIsInterview) return;
    if (speakOpen) suspendAudio();
    else resumeAudio();
  }, [speakOpen, recording.isRecording, recording.recordingIsInterview, suspendAudio, resumeAudio]);
  const [modeRequest, setModeRequest] = useState<{ mode: "typed" | "speak"; nonce: number }>();
  const workspaceRef = useRef<HTMLElement>(null);
  const interviewActive = interview.active !== undefined;

  // A saved interview chose Typed or Speak at Start: switch the panel there, and in Speak ask consent once the question is set.
  useEffect(() => {
    if (interview.active) setModeRequest({ mode: interview.active.meta.mode, nonce: Date.now() });
  }, [interview.active?.canvasId]);

  useEffect(() => {
    if (!interview.speakRequested || !recording.isRecording || liveInterview.live.status !== "idle") return;
    if (!chatbot.chatbotState.interviewQuestionFull) return;
    if (liveInterview.startBlockedReason) {
      addToast({ title: "Speak interview", message: liveInterview.startBlockedReason, variant: "error" });
    } else {
      liveInterview.requestStart();
    }
    interview.clearSpeakRequest();
  }, [interview.speakRequested, recording.isRecording, chatbot.chatbotState.interviewQuestionFull, liveInterview.live.status]);

  // Free drawing, the dashboard and the feedback page share one window; the editor stays mounted so an interview keeps running behind them.
  const editorHidden = interview.screen !== "editor";
  useEffect(() => {
    if (workspaceRef.current) workspaceRef.current.inert = editorHidden;
  }, [editorHidden]);

  // The first launch has no canvas; the dashboard is home, so the forced Create Canvas prompt waits until the editor is opened.
  useEffect(() => {
    if (canvas.activeCanvasId && canvas.nameDialog?.mode === "create" && canvas.nameDialog.forced) {
      canvas.setNameDialog(undefined);
    }
  }, [canvas.activeCanvasId, canvas.nameDialog]);

  useEffect(() => {
    localStorage.setItem(storageKey, String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  useEffect(() => {
    document.documentElement.dataset.theme = canvas.activeTheme;
    document.documentElement.dataset.keenMode = canvas.activeTheme;
    void window.windowAPI?.setTheme(canvas.activeTheme).catch(() => undefined);
  }, [canvas.activeTheme]);

  useEffect(() => {
    if (canvas.activeCanvasId) {
      void refreshRecordings(canvas.activeCanvasId);
    }
  }, [canvas.activeCanvasId, refreshRecordings]);

  useEffect(() => {
    function handleError(event: ErrorEvent) {
      event.preventDefault();
      const message = event.message || "An unexpected error occurred";
      addToast({ title: "Error", message, variant: "error" });
    }

    function handleUnhandledRejection(event: PromiseRejectionEvent) {
      event.preventDefault();
      const reason = event.reason;
      const message =
        reason instanceof Error
          ? reason.message
          : typeof reason === "string"
            ? reason
            : "An unhandled error occurred";
      addToast({ title: "Error", message, variant: "error" });
    }

    window.addEventListener("error", handleError);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);
    return () => {
      window.removeEventListener("error", handleError);
      window.removeEventListener("unhandledrejection", handleUnhandledRejection);
    };
  }, [addToast]);

  // Excalidraw also reports selection and scroll; only a changed element version counts as an edit for the orb.
  // A ref, so a stroke never re-renders the editor: the orb reads it on its own animation frames.
  const canvasEditedAtRef = useRef(0);
  const sceneVersionRef = useRef<number | null>(null);
  useEffect(() => {
    sceneVersionRef.current = null;
  }, [canvas.activeCanvasId]);

  const handleSceneChange = useCallback(
    (elements: readonly ExcalidrawElementData[], appState: Record<string, unknown>, files: Record<string, unknown>) => {
      canvas.handleSceneChange(elements, appState, files);
      const version = hashElementsVersion(elements as Parameters<typeof hashElementsVersion>[0]);
      if (sceneVersionRef.current !== null && sceneVersionRef.current !== version) canvasEditedAtRef.current = Date.now();
      sceneVersionRef.current = version;
      recording.recordChange(canvas.sceneRef.current);
    },
    [canvas.handleSceneChange, recording.recordChange],
  );

  const handleThemeChange = useCallback(
    (theme: "dark" | "light") => {
      canvas.handleThemeChange(theme);
      excalidrawApiRef.current?.updateScene({ appState: { theme } });
    },
    [canvas.handleThemeChange],
  );

  async function handleOpenRecording(recordingSummary: RecordingSummary) {
    const session = await loadRecording(recordingSummary.canvasId, recordingSummary.sessionId);
    setSelectedRecording(session);
    const loadedReport = await window.recordingAPI.loadJudge(recordingSummary.canvasId, recordingSummary.sessionId);
    recording.setJudgeReport(loadedReport ?? undefined);
  }

  // An interview's feedback is written once, at End, and retried from its own page: the plain Judge never runs on it.
  async function handleJudge(session = recording.lastSession) {
    if (!session) return;
    if (session.kind === "interview") {
      setSelectedRecording(undefined);
      await interview.openFeedback(session);
      return;
    }
    await recording.runJudgeEvaluation(session);
  }

  async function handleConfirmGenerate(domain: string | null, context: string) {
    if (!settings.openRouterApiKey || !canvas.activeCanvasId) return;

    setQuestionGenStatus({ state: "generating" });
    try {
      const { title, full } = await generateQuestion(
        settings.openRouterApiKey,
        settings.fastModel,
        { domain, context },
      );

      const textElement = createTextElement({ text: full, x: 100, y: 60, fontSize: 28, theme: canvas.activeTheme });
      const currentElements = excalidrawApiRef.current?.getSceneElements() ?? [];
      excalidrawApiRef.current?.updateScene({
        elements: [...currentElements, textElement],
      });

      if (recording.isRecording) {
        recording.recordCustomEvent(
          "question_generated",
          `Interview question: ${title}`,
        );
      }

      setQuestionGenStatus({ state: "done", question: title });
      chatbot.setQuestion(full, title);
      setQuestionDialogOpen(false);
      setTimeout(() => setQuestionGenStatus({ state: "idle" }), 2000);
    } catch (e) {
      setQuestionGenStatus({
        state: "error",
        error: e instanceof Error ? e.message : "Failed to generate question",
      });
    }
  }

  const handleExcalidrawApi = useCallback((api: ExcalidrawApi) => {
    excalidrawApiRef.current = api;
    apiCanvasIdRef.current = activeCanvasIdRef.current;
  }, []);

  const handleExcalidrawChange = useCallback(
    (elements: unknown, appState: unknown, files: unknown) =>
      handleSceneChange(
        elements as readonly ExcalidrawElementData[],
        appState as Record<string, unknown>,
        files as Record<string, unknown>,
      ),
    [handleSceneChange],
  );

  const showCanvas = canvas.activeCanvasId && canvas.initialData;

  const liveVoiceOn = liveInterview.live.status === "connecting" || liveInterview.live.status === "live";
  const captureStrip = (
    <CaptureStrip
      liveVoice={liveVoiceOn}
      muted={liveInterview.live.muted}
      dictating={chatbot.chatbotState.isListening}
      onToggleMute={liveInterview.toggleMute}
      onEndLiveVoice={liveInterview.end}
      onStopDictation={() => void chatbot.handleStopListening()}
    />
  );

  function blockWhileInterviewing() {
    addToast({
      title: "Interview running",
      message: "End the interview before switching, creating or deleting canvases.",
      variant: "error",
    });
  }

  return (
      <div className={`app-shell${interviewActive ? " has-interview-bar" : ""}`}>
        <header className="top-bar">
          <div className="brand">
            {!editorHidden && (
            <Button
              type="button"
              className="collapse-button"
              variant="outline"
              size="icon"
              onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen aria-hidden="true" size={16} />
              ) : (
                <PanelLeftClose aria-hidden="true" size={16} />
              )}
            </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
            >
              <Settings aria-hidden="true" size={16} />
            </Button>
            <UpdateButton status={updates.status} onCheck={updates.check} />
            {interview.screen !== "dashboard" && (
              <Button type="button" variant="outline" size="sm" onClick={() => interview.setScreen("dashboard")}>
                Practice
              </Button>
            )}
            <img className="brand-mark" src={logoUrl} alt="" width={24} height={24} />
            <div>
              <div className="title-line">
                <h1>SystemDesignPartner</h1>
              </div>
              {!editorHidden && <p>{canvas.activeCanvas?.name ?? "No canvas selected"}</p>}
            </div>
          </div>
        <Toolbar
          isRecording={recording.isRecording}
          isPaused={recording.isPaused}
          durationMs={recording.durationMs}
          theme={canvas.activeTheme}
          hasRecording={Boolean(recording.lastSession) && recording.lastSession?.kind !== "interview"}
          showBoardControls={!editorHidden}
          showRecordingControls={!interviewActive}
          onThemeChange={handleThemeChange}
          startDisabledReason={
            practiceClosing
              ? "The interview is ending. Wait until it is saved."
              : settings.enableAudioRecording && liveInterview.live.status !== "idle"
                ? "End the live interview before recording with audio"
                : undefined
          }
          onStart={() => {
            if (canvas.activeCanvas) {
              void recording.startRecording(canvas.activeCanvas.id, canvas.activeCanvas.name, canvas.sceneRef.current);
            }
          }}
          onPause={recording.pauseRecording}
          onResume={recording.resumeRecording}
          onStop={() =>
            interviewActive ? void interview.endInterview() : void recording.stopRecording(canvas.sceneRef.current)
          }
          onJudge={() => void handleJudge()}
          judgeStatus={recording.judgeStatus}
          enableJudge={settings.enableJudge}
          onGenerateQuestion={() => {
            setQuestionGenStatus({ state: "idle" });
            setQuestionDialogOpen(true);
          }}
          questionGenStatus={questionGenStatus}
          enableQuestionGen={settings.enableQuestionGen}
        />
      </header>

      {interview.active ? (
        <InterviewBar
          meta={interview.active.meta}
          durationMs={recording.durationMs}
          isPaused={recording.isPaused}
          ending={interview.ending}
          onEnd={() => void interview.endInterview()}
          onPause={recording.pauseRecording}
          onResume={recording.resumeRecording}
        />
      ) : null}

      <main ref={workspaceRef} className={`workspace ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
        <Sidebar
          canvases={canvas.canvases}
          activeCanvasId={canvas.activeCanvasId}
          isRecording={recording.isRecording}
          recordings={recordings}
          onCreateCanvas={() => (interviewActive ? blockWhileInterviewing() : canvas.setNameDialog({ mode: "create" }))}
          onRenameCanvas={(c) => canvas.setNameDialog({ mode: "rename", canvas: c })}
          onDeleteCanvas={(c) => {
            if (interviewActive) return blockWhileInterviewing();
            void canvas.handleDeleteCanvas(c);
          }}
          onSelectCanvas={(c) => (interviewActive ? blockWhileInterviewing() : canvas.requestCanvasSwitch(c))}
          onOpenRecording={(recordingSummary) => void handleOpenRecording(recordingSummary)}
        />

        <section className="canvas-host">
          {canvas.loading ? <div className="center-state">Loading...</div> : null}
          {!canvas.loading && !showCanvas ? (
            <div className="center-state">Create a canvas to start drawing.</div>
          ) : null}
          {showCanvas ? (
            <Excalidraw
              key={canvas.activeCanvasId}
              initialData={canvas.initialData as never}
              theme={canvas.activeTheme}
              excalidrawAPI={handleExcalidrawApi}
              onChange={handleExcalidrawChange}
            />
          ) : null}

          {settings.enableChatbot && (
            <ChatbotPanel
              state={chatbot.chatbotState}
              onAsk={(question, source, signal, retry) => chatbot.askTurn(question, source, signal, retry)}
              onDictationSink={chatbot.setDictationSink}
              onStartListening={chatbot.handleStartListening}
              onStopListening={() => void chatbot.handleStopListening()}
              onToggle={chatbot.toggleOpen}
              liveInterview={liveInterview}
              modeRequest={modeRequest}
              savesCaptions={interviewActive}
              consentAllowed={!editorHidden}
              closing={practiceClosing}
              usingChatgptPlan={chatbot.usingChatgptPlan}
              onManageUsage={() => void window.chatgptPlanAPI.openManageUsage()}
              canvasEditedAtRef={canvasEditedAtRef}
            />
          )}
        </section>
      </main>

      {interview.screen === "dashboard" ? (
        <div className="practice-layer">
          {captureStrip}
          <PracticeDashboard
            interviews={interview.interviews}
            listState={interview.listState}
            runningTitle={interview.active?.meta.questionTitle}
            drafts={interview.drafts}
            draftsUnreadable={interview.draftsUnreadable}
            resumeBlockedReason={
              interviewActive
                ? "An interview is already running. End it before resuming another."
                : interview.starting
                  ? "An interview is starting."
                  : undefined
            }
            announcement={whatsNew.view ? <WhatsNewNote view={whatsNew.view} onDismiss={whatsNew.dismiss} /> : null}
            onResume={(draft) => void interview.resumeInterview(draft)}
            onGetFeedback={(draft) => void interview.getFeedbackForDraft(draft)}
            onDiscardDraft={(draft) => void interview.discardDraft(draft)}
            onStart={() => setStartOpen(true)}
            onReturnToInterview={() => interview.setScreen("editor")}
            onOpenFeedback={(row) => void interview.openFeedback(row)}
            onRetryLoad={() => void interview.refreshInterviews()}
          />
        </div>
      ) : null}

      {interview.screen === "feedback" && interview.feedback ? (
        <div ref={practiceLayerRef} className={practiceLayerClass}>
          {captureStrip}
          <FeedbackPage
            view={interview.feedback}
            onBack={() => interview.setScreen("dashboard")}
            onTryAgain={() => void interview.retryFeedback()}
            onOpenReplay={interview.openReplay}
            onOpenTutor={openTutor}
          />
        </div>
      ) : null}

      {interview.screen === "replay" && interview.feedback?.session ? (
        <div ref={practiceLayerRef} className={practiceLayerClass}>
          {captureStrip}
          <ReplayPage
            session={interview.feedback.session}
            startAtMs={interview.replayAtMs}
            onBack={() => interview.setScreen("feedback")}
            onOpenTutor={openTutor}
            positionRef={replayPositionRef}
          />
        </div>
      ) : null}

      {tutorShown && tutorSession ? (
        <TutorPanel
          key={`${tutorSession.canvasId}/${tutorSession.sessionId}`}
          thread={tutor.threadFor(tutorSession)}
          expanded={tutorWindow.expanded}
          minimized={tutorWindow.minimized}
          blockedReason={
            settings.openRouterApiKey.trim() === ""
              ? "The tutor answers with your OpenRouter key. Add one in Settings, then ask here."
              : undefined
          }
          onOpenSettings={() => setSettingsOpen(true)}
          chat={tutor.chatFor(tutorSession, interview.feedback?.report)}
          getMoment={() => (interview.screen === "replay" ? replayPositionRef.current : undefined)}
          onClear={() => tutor.clear(tutorSession)}
          onToggleExpanded={() => setTutorWindow((w) => ({ ...w, expanded: !w.expanded }))}
          onMinimize={() => setTutorWindow((w) => ({ ...w, minimized: true }))}
          onRestore={() => setTutorWindow((w) => ({ ...w, minimized: false }))}
          onClose={closeTutor}
        />
      ) : null}

      <StartPracticeDialog
        open={startOpen}
        onOpenChange={setStartOpen}
        blockedReason={
          interviewActive
            ? "An interview is already running. End it before starting another."
            : recording.isRecording
              ? "Stop the current recording before starting a practice."
              : !settings.enableChatbot
                ? "Turn on the interviewer in Settings to practice."
                : undefined
        }
        speakBlockedReason={liveInterview.keyBlockedReason}
        canGenerate={Boolean(settings.openRouterApiKey) && settings.enableQuestionGen}
        defaultQuestion={sampleForNewUser(interview.listState, interview.interviews, DEFAULT_QUESTION)}
        starting={interview.starting}
        domains={domains}
        onGenerate={(domain, context) => generateQuestion(settings.openRouterApiKey, settings.fastModel, { domain, context })}
        onStart={(request) => void interview.startInterview(request).then(() => setStartOpen(false))}
      />

      {canvas.nameDialog?.mode === "create" && !(editorHidden && canvas.nameDialog.forced) ? (
        <NameDialog
          title="Create Canvas"
          actionLabel="Create"
          onCancel={canvas.nameDialog.forced ? undefined : () => canvas.setNameDialog(undefined)}
          onSubmit={(name) => (interviewActive ? blockWhileInterviewing() : void canvas.handleCreateCanvas(name))}
        />
      ) : null}

      {canvas.nameDialog?.mode === "rename" ? (
        <NameDialog
          title="Rename Canvas"
          actionLabel="Save"
          initialName={canvas.nameDialog.canvas.name}
          onCancel={() => canvas.setNameDialog(undefined)}
          onSubmit={(name) => void canvas.handleRenameCanvas(name)}
        />
      ) : null}

      {canvas.pendingSwitch ? (
        <ConfirmDialog
          title="Switch Canvas?"
          message={
            recording.isRecording
              ? "Switching canvases will stop and save the active recording before loading the next canvas."
              : "Switching canvases will save the current canvas before loading the next one."
          }
          confirmLabel="Switch"
          onCancel={() => canvas.setPendingSwitch(undefined)}
          onConfirm={() => void canvas.confirmSwitch()}
        />
      ) : null}

      {selectedRecording ? (
        <RecordingDetail
          session={selectedRecording}
          onClose={() => setSelectedRecording(undefined)}
          onDeleted={(deletedSession) => {
            setSelectedRecording(undefined);
            recording.setLastSession((current) =>
              current?.sessionId === deletedSession.sessionId ? undefined : current,
            );
            setRecordings((current) =>
              current.filter((r) => r.sessionId !== deletedSession.sessionId),
            );
            void refreshRecordings();
          }}
          onJudge={(session) => {
            recording.setLastSession(session);
            void handleJudge(session);
          }}
          onViewReport={() => recording.setShowJudgeReport(true)}
          onRetryTranscription={(session) => recording.retryTranscription(session)}
          judgeReport={recording.judgeReport}
          judgeStatus={recording.judgeStatus}
          enableJudge={settings.enableJudge}
          transcriptionStatus={recording.transcriptionStatus}
        />
      ) : null}

        <SettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          settings={settings}
          onUpdateSettings={updateSettings}
          onKeyChanged={() => void liveInterview.refreshKey()}
          buildName={`${buildLabel(appBuild.date)} (${appBuild.commit})`}
          onShowWhatsNew={showWhatsNew}
          updates={updates}
        />

        <QuestionDialog
          open={questionDialogOpen}
          onOpenChange={setQuestionDialogOpen}
          isGenerating={questionGenStatus.state === "generating"}
          error={questionGenStatus.state === "error" ? questionGenStatus.error : undefined}
          onGenerate={handleConfirmGenerate}
        />

        {recording.showJudgeReport && recording.judgeReport && selectedRecording && (
          <JudgeReportDialog
            report={recording.judgeReport}
            canvasName={selectedRecording.canvasName}
            durationMs={selectedRecording.durationMs}
            question={selectedRecording.question}
            onClose={() => recording.setShowJudgeReport(false)}
          />
        )}
      </div>
  );
}
