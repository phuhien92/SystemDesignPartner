import { contextBridge, ipcRenderer } from "electron";
import type { CanvasTheme, ExcalidrawFile } from "../src/entities/canvas/model/types";
import type { RecordingSession, JudgeReport } from "../src/entities/recording/model/types";
import type { ChatgptPlanTurn } from "../src/entities/chatgpt-plan/model/types";
import type { InterviewDraft } from "../src/features/interviews/model/draft";
import type { Size } from "../src/entities/settings/model/size";
import type { Settings } from "../src/entities/settings/model/types";
import type { UpdateStatus } from "../src/entities/updates/model/types";
import type { BuildStamp } from "../src/features/whats-new/model/types";

contextBridge.exposeInMainWorld("canvasAPI", {
  list: () => ipcRenderer.invoke("canvas:list"),
  create: (name: string) => ipcRenderer.invoke("canvas:create", name),
  load: (canvasId: string) => ipcRenderer.invoke("canvas:load", canvasId),
  save: (canvasId: string, data: ExcalidrawFile) =>
    ipcRenderer.invoke("canvas:save", canvasId, data),
  rename: (canvasId: string, name: string) =>
    ipcRenderer.invoke("canvas:rename", canvasId, name),
  delete: (canvasId: string) => ipcRenderer.invoke("canvas:delete", canvasId),
});

contextBridge.exposeInMainWorld("recordingAPI", {
  list: (canvasId: string) => ipcRenderer.invoke("recording:list", canvasId),
  load: (canvasId: string, sessionId: string) =>
    ipcRenderer.invoke("recording:load", canvasId, sessionId),
  save: (canvasId: string, session: RecordingSession) =>
    ipcRenderer.invoke("recording:save", canvasId, session),
  saveExisting: (canvasId: string, session: RecordingSession) =>
    ipcRenderer.invoke("recording:save-existing", canvasId, session),
  delete: (canvasId: string, sessionId: string) =>
    ipcRenderer.invoke("recording:delete", canvasId, sessionId),
  saveAudio: (canvasId: string, sessionId: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke("recording:save-audio", canvasId, sessionId, buffer),
  loadAudio: (canvasId: string, sessionId: string) =>
    ipcRenderer.invoke("recording:load-audio", canvasId, sessionId),
  saveJudge: (canvasId: string, sessionId: string, report: JudgeReport) =>
    ipcRenderer.invoke("recording:save-judge", canvasId, sessionId, report),
  loadJudge: (canvasId: string, sessionId: string) =>
    ipcRenderer.invoke("recording:load-judge", canvasId, sessionId),
});

contextBridge.exposeInMainWorld("interviewAPI", {
  list: () => ipcRenderer.invoke("interview:list"),
});

contextBridge.exposeInMainWorld("interviewDraftAPI", {
  list: () => ipcRenderer.invoke("interview-draft:list"),
  load: (canvasId: string, sessionId: string) => ipcRenderer.invoke("interview-draft:load", canvasId, sessionId),
  save: (canvasId: string, draft: InterviewDraft) => ipcRenderer.invoke("interview-draft:save", canvasId, draft),
  appendAudio: (canvasId: string, sessionId: string, bytes: ArrayBuffer) =>
    ipcRenderer.invoke("interview-draft:append-audio", canvasId, sessionId, bytes),
  discard: (canvasId: string, sessionId: string) => ipcRenderer.invoke("interview-draft:discard", canvasId, sessionId),
});

contextBridge.exposeInMainWorld("settingsAPI", {
  load: () => ipcRenderer.invoke("settings:load"),
  save: (settings: Settings) => ipcRenderer.invoke("settings:save", settings),
});

contextBridge.exposeInMainWorld("liveAPI", {
  keyStatus: () => ipcRenderer.invoke("live:key-status"),
  saveKey: (key: string) => ipcRenderer.invoke("live:key-save", key),
  clearKey: () => ipcRenderer.invoke("live:key-clear"),
  geminiToken: () => ipcRenderer.invoke("live:gemini-token"),
  signal: (offerSdp: string, model: string) => ipcRenderer.invoke("live:signal", { offerSdp, model }),
});

contextBridge.exposeInMainWorld("chatgptPlanAPI", {
  status: () => ipcRenderer.invoke("chatgpt-plan:status"),
  signIn: (differentAccount?: boolean) => ipcRenderer.invoke("chatgpt-plan:sign-in", differentAccount),
  cancelSignIn: () => ipcRenderer.invoke("chatgpt-plan:cancel-sign-in"),
  signOut: () => ipcRenderer.invoke("chatgpt-plan:sign-out"),
  acknowledgeNotice: () => ipcRenderer.invoke("chatgpt-plan:acknowledge-notice"),
  listModels: () => ipcRenderer.invoke("chatgpt-plan:list-models"),
  chat: (turn: ChatgptPlanTurn) => ipcRenderer.invoke("chatgpt-plan:chat", turn),
  openManageUsage: () => ipcRenderer.invoke("chatgpt-plan:open-manage-usage"),
});

contextBridge.exposeInMainWorld("recorderAPI", {
  export: (defaultPath: string, json: string) =>
    ipcRenderer.invoke("recorder:export", defaultPath, json),
});

contextBridge.exposeInMainWorld("whatsNewAPI", {
  claim: (ids: string[], build: BuildStamp) => ipcRenderer.invoke("whats-new:claim", { ids, build }),
  last: () => ipcRenderer.invoke("whats-new:last"),
  onOpen: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on("whats-new:open", handler);
    return () => {
      ipcRenderer.removeListener("whats-new:open", handler);
    };
  },
});

contextBridge.exposeInMainWorld("updatesAPI", {
  status: () => ipcRenderer.invoke("updates:status"),
  check: () => ipcRenderer.invoke("updates:check"),
  onStatus: (listener: (status: UpdateStatus) => void) => {
    const handler = (_event: unknown, status: UpdateStatus) => listener(status);
    ipcRenderer.on("updates:status", handler);
    return () => {
      ipcRenderer.removeListener("updates:status", handler);
    };
  },
});

contextBridge.exposeInMainWorld("windowAPI", {
  setTheme: (theme: CanvasTheme) => ipcRenderer.invoke("window:set-theme", theme),
  setSize: (size: Size) => ipcRenderer.invoke("window:set-size", size),
  onSizeChanged: (listener: (size: Size) => void) => {
    const handler = (_event: unknown, size: Size) => listener(size);
    ipcRenderer.on("window:size-changed", handler);
    return () => {
      ipcRenderer.removeListener("window:size-changed", handler);
    };
  },
});
