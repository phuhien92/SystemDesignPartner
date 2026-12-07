/// <reference types="vite/client" />

import type { RecordingSession, RecordingSummary } from "./entities/recording";
import type { JudgeReport } from "./entities/recording";
import type { InterviewSummary } from "./entities/interview";
import type { ChatgptPlanAPI } from "./entities/chatgpt-plan/model/types";
import type { InterviewDraft, InterviewDraftSummary } from "./features/interviews/model/draft";
import type { Settings } from "./entities/settings/model/types";
import type { Size } from "./entities/settings/model/size";
import type { ShownNote } from "./features/whats-new/model/delivery";
import type { UpdateStatus } from "./entities/updates/model/types";
import type { BuildStamp } from "./features/whats-new/model/types";
import type { CanvasMeta, CanvasIndex, CanvasTheme, ExcalidrawFile } from "./entities/canvas";

declare global {
  /** Stamped by vite.config.ts. */
  const __SDP_BUILD__: BuildStamp;

  interface Window {
    canvasAPI: {
      list: () => Promise<CanvasIndex>;
      create: (name: string) => Promise<CanvasMeta>;
      load: (canvasId: string) => Promise<unknown>;
      save: (canvasId: string, data: ExcalidrawFile) => Promise<CanvasMeta | undefined>;
      rename: (canvasId: string, name: string) => Promise<CanvasMeta | undefined>;
      delete: (canvasId: string) => Promise<CanvasIndex>;
    };
    recordingAPI: {
      list: (canvasId: string) => Promise<RecordingSummary[]>;
      load: (canvasId: string, sessionId: string) => Promise<RecordingSession>;
      save: (canvasId: string, session: RecordingSession) => Promise<RecordingSummary[]>;
      saveExisting: (canvasId: string, session: RecordingSession) => Promise<void>;
      delete: (canvasId: string, sessionId: string) => Promise<RecordingSummary[]>;
      saveAudio: (canvasId: string, sessionId: string, buffer: ArrayBuffer) => Promise<void>;
      loadAudio: (canvasId: string, sessionId: string) => Promise<ArrayBuffer | null>;
      saveJudge: (canvasId: string, sessionId: string, report: JudgeReport) => Promise<void>;
      loadJudge: (canvasId: string, sessionId: string) => Promise<JudgeReport | null>;
    };
    interviewAPI: {
      list: () => Promise<{ interviews: InterviewSummary[]; unreadable: number }>;
    };
    interviewDraftAPI: {
      list: () => Promise<{ drafts: InterviewDraftSummary[]; unreadable: number }>;
      load: (canvasId: string, sessionId: string) => Promise<{ draft: InterviewDraft; audio: ArrayBuffer | null }>;
      save: (canvasId: string, draft: InterviewDraft) => Promise<{ saved: boolean }>;
      appendAudio: (canvasId: string, sessionId: string, bytes: ArrayBuffer) => Promise<{ saved: boolean }>;
      discard: (canvasId: string, sessionId: string) => Promise<void>;
    };
    recorderAPI: {
      export: (
        defaultPath: string,
        json: string,
      ) => Promise<{ canceled: boolean; filePath?: string }>;
    };
    liveAPI: {
      keyStatus: () => Promise<{ stored: boolean; secure: boolean }>;
      saveKey: (key: string) => Promise<{ ok: true } | { ok: false; error: string }>;
      clearKey: () => Promise<void>;
      geminiToken: () => Promise<{ ok: true; token: string } | { ok: false; error: string; retryable?: true }>;
      signal: (
        offerSdp: string,
        model: string,
      ) => Promise<{ ok: true; sdp: string } | { ok: false; error: string }>;
    };
    chatgptPlanAPI: ChatgptPlanAPI;
    whatsNewAPI: {
      claim: (ids: string[], build: BuildStamp) => Promise<{ show: string[]; from?: { commit: string; date: string } }>;
      last: () => Promise<ShownNote | null>;
      /** Runs when Help > What's New is chosen. Returns the function that stops listening. */
      onOpen: (listener: () => void) => () => void;
    };
    updatesAPI: {
      status: () => Promise<UpdateStatus>;
      check: () => Promise<UpdateStatus>;
      /** Runs on every change of the update status. Returns the function that stops listening. */
      onStatus: (listener: (status: UpdateStatus) => void) => () => void;
    };
    settingsAPI: {
      load: () => Promise<Settings>;
      save: (settings: Settings) => Promise<void>;
    };
    windowAPI?: {
      setTheme: (theme: CanvasTheme) => Promise<void>;
      setSize: (size: Size) => Promise<void>;
      onSizeChanged: (listener: (size: Size) => void) => () => void;
    };
  }
}

export {};
