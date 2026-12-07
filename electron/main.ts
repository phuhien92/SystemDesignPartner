import { app, BrowserWindow, dialog, ipcMain, Menu, net, type MenuItemConstructorOptions, safeStorage, shell } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { openLinksInBrowser } from "./externalLinks";
import { createLiveBridge } from "./liveBridge";
import { listInterviewSummaries } from "./interviewIndex";
import { appendDraftAudio, discardDraft, listDrafts, loadDraft, saveDraft } from "./interviewDrafts";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaultSettings, type Settings } from "../src/entities/settings/model/types";
import { DEFAULT_SIZE, keepStoredSize, normalizeSize, stepSize, type Size } from "../src/entities/settings/model/size";
import type { ExcalidrawFile } from "../src/entities/canvas/model/types";
import { registerChatgptPlanHandlers } from "./chatgptPlan/ipc";
import { claimWhatsNew, lastWhatsNew } from "./whatsNew";
import { createUpdateChecker, detectInstall, scheduleChecks } from "./updates";
import { applyWindowTheme, startupWindowBackgroundColor } from "./windowTheme";
import type { BuildStamp } from "../src/features/whats-new/model/types";

type CanvasMeta = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

type CanvasIndex = {
  lastActiveId?: string;
  canvases: CanvasMeta[];
};

type RecordingSummary = {
  sessionId: string;
  canvasId: string;
  canvasName: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  eventCount: number;
  hasAudio?: boolean;
  hasTranscription?: boolean;
  kind?: "interview";
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const blankExcalidrawFile = () => ({
  type: "excalidraw",
  version: 2,
  source: "system-design-ai",
  elements: [],
  appState: {
    theme: "light",
    viewBackgroundColor: "#ffffff",
  },
  files: {},
});

const settingsPath = () => path.join(app.getPath("userData"), "settings.json");

async function readSettings(): Promise<Settings> {
  await ensureStorage();
  if (!existsSync(settingsPath())) {
    return defaultSettings;
  }
  try {
    const raw = await readFile(settingsPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return { ...defaultSettings, ...parsed, size: normalizeSize(parsed.size) };
  } catch {
    return defaultSettings;
  }
}

// Settings writes run one after another so a size change and a form save cannot interleave in the file.
let settingsWrites: Promise<unknown> = Promise.resolve();

function writeSettings(settings: Settings): Promise<void> {
  const write = settingsWrites.then(async () => {
    await ensureStorage();
    await writeFile(settingsPath(), JSON.stringify(keepStoredSize(settings, currentSize), null, 2), "utf8");
  });
  settingsWrites = write.catch(() => {});
  return write;
}

let currentSize: Size = DEFAULT_SIZE;

// Size is Electron's page zoom, not CSS zoom: the board's pointer maths stays right (docs/adr/0016-size-uses-page-zoom.md).
async function setSize(size: Size, save: boolean) {
  currentSize = size;
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.setZoomFactor(size / 100);
    window.webContents.send("window:size-changed", size);
  }
  if (save) await writeSettings({ ...(await readSettings()), size });
}

const canvasesRoot = () => path.join(app.getPath("userData"), "canvases");
const indexPath = () => path.join(canvasesRoot(), "index.json");
const canvasDir = (canvasId: string) => path.join(canvasesRoot(), canvasId);
const canvasFile = (canvasId: string) => path.join(canvasDir(canvasId), "canvas.excalidraw");
const recordingsDir = (canvasId: string) => path.join(canvasDir(canvasId), "recordings");
const recordingFile = (canvasId: string, sessionId: string) =>
  path.join(recordingsDir(canvasId), `${sessionId}.json`);
const audioFile = (canvasId: string, sessionId: string) =>
  path.join(recordingsDir(canvasId), `${sessionId}.webm`);
const judgeFile = (canvasId: string, sessionId: string) =>
  path.join(recordingsDir(canvasId), `${sessionId}.judge.json`);

async function ensureStorage() {
  await mkdir(canvasesRoot(), { recursive: true });
}

async function readIndex(): Promise<CanvasIndex> {
  await ensureStorage();
  if (!existsSync(indexPath())) {
    return { canvases: [] };
  }

  try {
    const raw = await readFile(indexPath(), "utf8");
    const parsed = JSON.parse(raw) as CanvasIndex;
    return {
      canvases: Array.isArray(parsed.canvases) ? parsed.canvases : [],
      lastActiveId: parsed.lastActiveId,
    };
  } catch {
    return { canvases: [] };
  }
}

async function writeIndex(index: CanvasIndex) {
  await ensureStorage();
  await writeFile(indexPath(), JSON.stringify(index, null, 2), "utf8");
}

async function updateCanvasMeta(
  canvasId: string,
  updater: (canvas: CanvasMeta) => CanvasMeta,
): Promise<CanvasMeta | undefined> {
  const index = await readIndex();
  let updated: CanvasMeta | undefined;
  index.canvases = index.canvases.map((canvas) => {
    if (canvas.id !== canvasId) {
      return canvas;
    }
    updated = updater(canvas);
    return updated;
  });
  await writeIndex(index);
  return updated;
}

async function createCanvas(name: string) {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error("Canvas name is required.");
  }

  const index = await readIndex();
  const now = new Date().toISOString();
  const canvas: CanvasMeta = {
    id: randomUUID(),
    name: trimmed,
    createdAt: now,
    updatedAt: now,
  };

  await mkdir(recordingsDir(canvas.id), { recursive: true });
  await writeFile(canvasFile(canvas.id), JSON.stringify(blankExcalidrawFile(), null, 2), "utf8");

  index.canvases.push(canvas);
  index.lastActiveId = canvas.id;
  await writeIndex(index);
  return canvas;
}

async function listCanvases() {
  const index = await readIndex();
  return index;
}

async function loadCanvas(canvasId: string) {
  if (!existsSync(canvasFile(canvasId))) {
    await mkdir(recordingsDir(canvasId), { recursive: true });
    await writeFile(canvasFile(canvasId), JSON.stringify(blankExcalidrawFile(), null, 2), "utf8");
  }

  const raw = await readFile(canvasFile(canvasId), "utf8");
  const index = await readIndex();
  index.lastActiveId = canvasId;
  await writeIndex(index);
  return JSON.parse(raw);
}

async function saveCanvas(canvasId: string, data: ExcalidrawFile) {
  const now = new Date().toISOString();
  await mkdir(recordingsDir(canvasId), { recursive: true });
  await writeFile(canvasFile(canvasId), JSON.stringify(data, null, 2), "utf8");

  const index = await readIndex();
  index.canvases = index.canvases.map((canvas) =>
    canvas.id === canvasId ? { ...canvas, updatedAt: now } : canvas,
  );
  index.lastActiveId = canvasId;
  await writeIndex(index);
  return index.canvases.find((canvas) => canvas.id === canvasId);
}

async function renameCanvas(canvasId: string, name: string) {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error("Canvas name is required.");
  }
  return updateCanvasMeta(canvasId, (canvas) => ({
    ...canvas,
    name: trimmed,
    updatedAt: new Date().toISOString(),
  }));
}

// Deleting and every write derived from a recording (feedback, transcription, audio) take turns, so a late
// write finds the recording gone and stops instead of bringing a deleted interview back.
let recordingWrites: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = recordingWrites.then(work, work);
  recordingWrites = run.catch(() => undefined);
  return run;
}

function requireRecording(canvasId: string, sessionId: string) {
  if (!existsSync(recordingFile(canvasId, sessionId))) {
    throw new Error("This recording was deleted, so the change was not saved.");
  }
}

function deleteCanvas(canvasId: string) {
  return inTurn(() => deleteCanvasNow(canvasId));
}

async function deleteCanvasNow(canvasId: string) {
  const index = await readIndex();
  const nextCanvases = index.canvases.filter((canvas) => canvas.id !== canvasId);
  await rm(canvasDir(canvasId), { recursive: true, force: true });
  await writeIndex({
    canvases: nextCanvases,
    lastActiveId:
      index.lastActiveId === canvasId ? nextCanvases[0]?.id : index.lastActiveId,
  });
  return listCanvases();
}

async function listRecordings(canvasId: string): Promise<RecordingSummary[]> {
  await mkdir(recordingsDir(canvasId), { recursive: true });
  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(recordingsDir(canvasId), { withFileTypes: true });
  const results = await Promise.allSettled(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json") && !entry.name.includes(".judge."))
      .map(async (entry): Promise<RecordingSummary> => {
        const raw = await readFile(path.join(recordingsDir(canvasId), entry.name), "utf8");
        const session = JSON.parse(raw) as Record<string, any>;
        return {
          sessionId: session.sessionId,
          canvasId,
          canvasName: session.canvasName,
          startedAt: session.startedAt,
          endedAt: session.endedAt,
          durationMs: session.durationMs,
          eventCount: session.eventCount,
          hasAudio: session.hasAudio,
          hasTranscription: Boolean(session.transcription && session.transcription.length > 0),
          ...(session.kind === "interview" ? { kind: "interview" as const } : {}),
        };
      }),
  );
  const summaries = results
    .filter((r): r is PromiseFulfilledResult<RecordingSummary> => r.status === "fulfilled")
    .map((r) => r.value);
  return summaries.sort(
    (left, right) =>
      new Date(right.startedAt).getTime() - new Date(left.startedAt).getTime(),
  );
}

async function loadRecording(canvasId: string, sessionId: string) {
  const raw = await readFile(recordingFile(canvasId, sessionId), "utf8");
  return JSON.parse(raw);
}

async function saveRecording(canvasId: string, session: { sessionId: string }) {
  await mkdir(recordingsDir(canvasId), { recursive: true });
  await writeFile(
    recordingFile(canvasId, session.sessionId),
    JSON.stringify(session, null, 2),
    "utf8",
  );
  // The file is already written: a failure to list the folder afterwards is not a failure to save.
  return listRecordings(canvasId).catch(() => [] as RecordingSummary[]);
}

function saveJudge(canvasId: string, sessionId: string, report: unknown): Promise<void> {
  return inTurn(async () => {
    requireRecording(canvasId, sessionId);
    await writeFile(judgeFile(canvasId, sessionId), JSON.stringify(report, null, 2), "utf8");
  });
}

/** Rewrites a recording that must still exist (transcription merged in later); never creates one. */
function saveExistingRecording(canvasId: string, session: { sessionId: string }) {
  return inTurn(async () => {
    requireRecording(canvasId, session.sessionId);
    await writeFile(recordingFile(canvasId, session.sessionId), JSON.stringify(session, null, 2), "utf8");
  });
}

async function loadJudge(canvasId: string, sessionId: string): Promise<unknown | null> {
  const filePath = judgeFile(canvasId, sessionId);
  if (!existsSync(filePath)) return null;
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function deleteRecording(canvasId: string, sessionId: string) {
  await inTurn(async () => {
    await rm(recordingFile(canvasId, sessionId), { force: true });
    await rm(audioFile(canvasId, sessionId), { force: true });
    await rm(judgeFile(canvasId, sessionId), { force: true });
  });
  // A draft left beside a deleted interview would offer to resume one the person removed.
  await discardDraft(canvasesRoot(), canvasId, sessionId).catch((e) => console.error("Removing the interview draft failed:", e));
  return listRecordings(canvasId);
}

function saveAudio(canvasId: string, sessionId: string, buffer: ArrayBuffer) {
  return inTurn(async () => {
    requireRecording(canvasId, sessionId);
    await writeFile(audioFile(canvasId, sessionId), Buffer.from(buffer));
  });
}

async function loadAudio(canvasId: string, sessionId: string): Promise<ArrayBuffer | null> {
  const filePath = audioFile(canvasId, sessionId);
  if (!existsSync(filePath)) return null;
  const buf = await readFile(filePath);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

async function exportJson(defaultPath: string, json: string) {
  const result = await dialog.showSaveDialog({
    title: "Export recording",
    defaultPath,
    filters: [{ name: "JSON", extensions: ["json"] }],
  });

  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  await writeFile(result.filePath, json, "utf8");
  return { canceled: false, filePath: result.filePath };
}

let creatingWindow = false;

async function createWindow() {
  if (creatingWindow) return;
  creatingWindow = true;
  try {
    const backgroundColor = await startupWindowBackgroundColor(canvasesRoot());
    currentSize = (await readSettings()).size;
    if (BrowserWindow.getAllWindows().length > 0) return;
    const mainWindow = new BrowserWindow({
      width: 1280,
      height: 860,
      minWidth: 1100,
      minHeight: 640,
      backgroundColor,
      webPreferences: {
        preload: path.join(__dirname, "preload.mjs"),
        contextIsolation: true,
        nodeIntegration: false,
        zoomFactor: currentSize / 100,
      },
    });
    // A page load can reset the zoom Chromium keeps per page address.
    mainWindow.webContents.on("did-finish-load", () => mainWindow.webContents.setZoomFactor(currentSize / 100));
    openLinksInBrowser(mainWindow.webContents, (url) => shell.openExternal(url));

    if (process.env.VITE_DEV_SERVER_URL) {
      void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
    } else {
      void mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
    }
  } finally {
    creatingWindow = false;
  }
}

const liveKeyPath = () => path.join(app.getPath("userData"), "live-key.bin");

const liveBridge = createLiveBridge({
  safe: safeStorage,
  file: {
    read: async () => (existsSync(liveKeyPath()) ? readFile(liveKeyPath()) : null),
    write: async (data) => {
      await mkdir(app.getPath("userData"), { recursive: true });
      await writeFile(liveKeyPath(), data, { mode: 0o600 });
    },
    remove: () => rm(liveKeyPath(), { force: true }),
  },
  fetch: (url, init) => fetch(url, init),
  geminiKey: async () => (await readSettings()).geminiApiKey,
});

// Only the app's own page may use the key bridge.
function isAppFrame(url: string | undefined): boolean {
  if (!url) return false;
  const dev = process.env.VITE_DEV_SERVER_URL;
  if (dev) return url.startsWith(dev);
  return url.startsWith("file://") && url.includes("/dist/index.html");
}

function guarded<A extends unknown[], R>(handler: (...args: A) => Promise<R>) {
  return (event: Electron.IpcMainInvokeEvent, ...args: A) => {
    if (!isAppFrame(event.senderFrame?.url)) throw new Error("Not allowed.");
    return handler(...args);
  };
}

// The first menu bar this app has had. The standard roles keep Copy, Paste, zoom, full screen and Dev Tools where
// Electron's default menu had them; Help adds the way back to the What's new note.
function installMenu() {
  const help: MenuItemConstructorOptions = {
    role: "help",
    submenu: [
      {
        label: "What's New in SystemDesignPartner",
        click: () => BrowserWindow.getFocusedWindow()?.webContents.send("whats-new:open"),
      },
    ],
  };
  // Zoom In, Zoom Out and Actual Size step Size. Excalidraw handles the same keys itself while the board has focus,
  // and a key the page handles never reaches the menu.
  const sizeItem = (label: string, accelerator: string, run: () => Size, hidden = false): MenuItemConstructorOptions => ({
    label,
    accelerator,
    ...(hidden ? { visible: false, acceleratorWorksWhenHidden: true } : {}),
    click: () => void setSize(run(), true),
  });
  const viewMenu: MenuItemConstructorOptions = {
    label: "View",
    submenu: [
      { role: "reload" },
      { role: "forceReload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      sizeItem("Actual Size", "CommandOrControl+0", () => DEFAULT_SIZE),
      sizeItem("Zoom In", "CommandOrControl+Plus", () => stepSize(currentSize, 1)),
      sizeItem("Zoom In", "CommandOrControl+=", () => stepSize(currentSize, 1), true),
      sizeItem("Zoom In", "CommandOrControl+Shift+=", () => stepSize(currentSize, 1), true),
      sizeItem("Zoom Out", "CommandOrControl+-", () => stepSize(currentSize, -1)),
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  };
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === "darwin" ? [{ role: "appMenu" } as MenuItemConstructorOptions] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    viewMenu,
    { role: "windowMenu" },
    help,
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  installMenu();
  ipcMain.handle(
    "whats-new:claim",
    guarded((request: { ids: string[]; build: BuildStamp }) =>
      // Only an installed build, or one started with SDP_WHATS_NEW=1, may record a note as seen.
      claimWhatsNew(app.getPath("userData"), request.ids, request.build, app.isPackaged || process.env.SDP_WHATS_NEW === "1"),
    ),
  );
  ipcMain.handle("whats-new:last", guarded(() => lastWhatsNew(app.getPath("userData"))));
  // Source runs check only with SDP_UPDATES=1, as What's new records only with SDP_WHATS_NEW=1.
  const updates = createUpdateChecker({
    enabled: app.isPackaged || process.env.SDP_UPDATES === "1",
    installed: app.getVersion(),
    install: detectInstall(app.getPath("exe")),
    // An Intel build under Rosetta on an Apple silicon Mac updates to the arm64 disk image.
    arm64: process.arch === "arm64" || app.runningUnderARM64Translation,
    fetchLatest: (url, init) => net.fetch(url, init),
    now: Date.now,
    onChange: (status) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send("updates:status", status);
    },
  });
  ipcMain.handle("updates:status", guarded(async () => updates.status()));
  ipcMain.handle("updates:check", guarded(() => updates.check()));
  scheduleChecks(updates.check);
  ipcMain.handle("window:set-theme", (event, theme: unknown) => {
    if (!isAppFrame(event.senderFrame?.url)) throw new Error("Not allowed.");
    applyWindowTheme(BrowserWindow.fromWebContents(event.sender), theme);
  });
  ipcMain.handle("window:set-size", async (event, size: unknown) => {
    if (!isAppFrame(event.senderFrame?.url)) throw new Error("Not allowed.");
    await setSize(normalizeSize(size), true);
  });
  ipcMain.handle("live:key-status", guarded(() => liveBridge.status()));
  ipcMain.handle("live:key-save", guarded((key: string) => liveBridge.saveKey(String(key))));
  ipcMain.handle("live:key-clear", guarded(() => liveBridge.clearKey()));
  ipcMain.handle("live:gemini-token", guarded(() => liveBridge.geminiToken()));
  ipcMain.handle(
    "live:signal",
    guarded((request: { offerSdp: string; model: string }) => liveBridge.signal(request)),
  );

  ipcMain.handle("settings:load", readSettings);
  ipcMain.handle("settings:save", (_event, settings: Settings) => writeSettings(settings));

  ipcMain.handle("canvas:list", listCanvases);
  ipcMain.handle("canvas:create", (_event, name: string) => createCanvas(name));
  ipcMain.handle("canvas:load", (_event, canvasId: string) => loadCanvas(canvasId));
  ipcMain.handle("canvas:save", (_event, canvasId: string, data: ExcalidrawFile) =>
    saveCanvas(canvasId, data),
  );
  ipcMain.handle("canvas:rename", (_event, canvasId: string, name: string) =>
    renameCanvas(canvasId, name),
  );
  ipcMain.handle("canvas:delete", (_event, canvasId: string) => deleteCanvas(canvasId));

  ipcMain.handle("recording:list", (_event, canvasId: string) => listRecordings(canvasId));
  ipcMain.handle("interview:list", () => listInterviewSummaries(canvasesRoot()));
  ipcMain.handle("interview-draft:list", () => listDrafts(canvasesRoot()));
  ipcMain.handle("interview-draft:load", (_event, canvasId: string, sessionId: string) =>
    loadDraft(canvasesRoot(), canvasId, sessionId),
  );
  ipcMain.handle("interview-draft:save", (_event, canvasId: string, draft: unknown) =>
    saveDraft(canvasesRoot(), canvasId, draft),
  );
  ipcMain.handle("interview-draft:append-audio", (_event, canvasId: string, sessionId: string, bytes: ArrayBuffer) =>
    appendDraftAudio(canvasesRoot(), canvasId, sessionId, bytes),
  );
  ipcMain.handle("interview-draft:discard", (_event, canvasId: string, sessionId: string) =>
    discardDraft(canvasesRoot(), canvasId, sessionId),
  );
  ipcMain.handle("recording:load", (_event, canvasId: string, sessionId: string) =>
    loadRecording(canvasId, sessionId),
  );
  ipcMain.handle("recording:save", (_event, canvasId: string, session: { sessionId: string }) =>
    saveRecording(canvasId, session),
  );
  ipcMain.handle("recording:save-existing", (_event, canvasId: string, session: { sessionId: string }) =>
    saveExistingRecording(canvasId, session),
  );
  ipcMain.handle("recording:delete", (_event, canvasId: string, sessionId: string) =>
    deleteRecording(canvasId, sessionId),
  );
  ipcMain.handle("recording:save-audio", (_event, canvasId: string, sessionId: string, buffer: ArrayBuffer) =>
    saveAudio(canvasId, sessionId, buffer),
  );
  ipcMain.handle("recording:load-audio", (_event, canvasId: string, sessionId: string) =>
    loadAudio(canvasId, sessionId),
  );
  ipcMain.handle("recorder:export", (_event, defaultPath: string, json: string) =>
    exportJson(defaultPath, json),
  );

  ipcMain.handle("recording:save-judge", (_event, canvasId: string, sessionId: string, report: unknown) =>
    saveJudge(canvasId, sessionId, report),
  );
  ipcMain.handle("recording:load-judge", (_event, canvasId: string, sessionId: string) =>
    loadJudge(canvasId, sessionId),
  );

  registerChatgptPlanHandlers();

  void createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
