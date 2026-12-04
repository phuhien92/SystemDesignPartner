import { rounded } from "../../../shared/utils/utils";
import { AudioRecorder, type AudioChunk } from "../../../shared/lib/audio/AudioRecorder";
import {
  coalesceInteractionEvents,
  diffSnapshots,
  type InternalInteractionEvent,
  type SceneSnapshot,
} from "./diff";
import { activeElapsedMs } from "./clock";
import { saveRecording } from "./RecordingStore";
import { QUESTION_ELEMENT_ID, type InterviewMeta } from "../../../entities/interview/model/types";
import type { InteractionEvent, RecordingSession, RecordedAction } from "./types";
import { joinWebm } from "../../../shared/lib/audio/joinWebm";
import { INTERVIEW_DRAFT_VERSION, resumeAudioGap, type DraftEvent, type InterviewDraft } from "../../interviews/model/draft";
import type { SpeakCaption } from "../../interviews/model/transcript";
import type { ChatbotMessage } from "../../../shared/types";
import type { ExcalidrawElementData } from "../../../shared/types";

type SceneInput = {
  elements: readonly ExcalidrawElementData[];
  appState: Record<string, unknown>;
};

type ActiveSession = {
  sessionId: string;
  canvasId: string;
  canvasName: string;
  question?: string;
  interview?: InterviewMeta;
  startedAt: string;
  startedAtMs: number;
  events: InternalInteractionEvent[];
  audioFailed?: boolean;
  pausedAtMs?: number;
  totalPausedMs: number;
};

const SNAPSHOT_INTERVAL = 10;

// 1.5 adds resumes (an interview that was interrupted and resumed); 1.4 and older files read as before.
const RECORDING_SCHEMA_VERSION = "1.5";

const makeId = () =>
  globalThis.crypto?.randomUUID?.() ?? `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;

function snapshot(scene: SceneInput): SceneSnapshot {
  return {
    // Excalidraw grows an element in place while it is drawn. A kept reference would grow with it, so the next
    // diff would see no change and the created event would keep its 0 by 0 first look.
    elements: scene.elements.map((element) => ({ ...element })) as unknown as SceneSnapshot["elements"],
    appState: scene.appState,
  };
}

function sanitizeRecordingValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sanitizeRecordingValue);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, nestedValue]) => [
      key,
      sanitizeRecordingValue(nestedValue),
    ]),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function addValue(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  key: string,
  options: { defaultValue?: unknown; round?: boolean } = {},
) {
  if (!(key in source)) {
    return;
  }

  const value = options.round ? rounded(source[key]) : source[key];
  if (value == null) {
    return;
  }

  if ("defaultValue" in options && value === options.defaultValue) {
    return;
  }

  target[key] = value;
}

function compactBinding(value: unknown) {
  if (!isRecord(value) || typeof value.elementId !== "string") {
    return undefined;
  }

  return { elementId: value.elementId };
}

function compactPoints(value: unknown) {
  if (!Array.isArray(value)) {
    return undefined;
  }

  return value.map((point) =>
    Array.isArray(point) ? point.map((coordinate) => rounded(coordinate)) : point,
  );
}

function compactSceneElement(value: unknown) {
  if (!isRecord(value) || value.isDeleted === true) {
    return undefined;
  }

  const compact: Record<string, unknown> = {};
  addValue(compact, value, "id");
  addValue(compact, value, "type");
  addValue(compact, value, "x", { round: true });
  addValue(compact, value, "y", { round: true });
  addValue(compact, value, "width", { round: true });
  addValue(compact, value, "height", { round: true });
  addValue(compact, value, "angle", { defaultValue: 0, round: true });

  addValue(compact, value, "strokeColor");
  addValue(compact, value, "backgroundColor", { defaultValue: "transparent" });
  addValue(compact, value, "fillStyle", { defaultValue: "solid" });
  addValue(compact, value, "strokeWidth", { defaultValue: 2 });
  addValue(compact, value, "strokeStyle", { defaultValue: "solid" });
  addValue(compact, value, "roughness", { defaultValue: 1 });
  addValue(compact, value, "opacity", { defaultValue: 100 });

  addValue(compact, value, "text");
  addValue(compact, value, "originalText");
  addValue(compact, value, "containerId");
  addValue(compact, value, "baseline");
  addValue(compact, value, "fontSize");
  addValue(compact, value, "fontFamily");
  addValue(compact, value, "textAlign");
  addValue(compact, value, "verticalAlign");
  addValue(compact, value, "lineHeight");
  addValue(compact, value, "autoResize");
  addValue(compact, value, "boundElements");

  const points = compactPoints(value.points);
  if (points) {
    compact.points = points;
  }

  const startBinding = compactBinding(value.startBinding);
  if (startBinding) {
    compact.startBinding = startBinding;
  }

  const endBinding = compactBinding(value.endBinding);
  if (endBinding) {
    compact.endBinding = endBinding;
  }

  addValue(compact, value, "startArrowhead");
  addValue(compact, value, "endArrowhead");
  addValue(compact, value, "elbowed", { defaultValue: false });

  return sanitizeRecordingValue(compact);
}

function compactSceneElements(elements: readonly ExcalidrawElementData[]): ExcalidrawElementData[] {
  return elements.map(compactSceneElement).filter((element): element is ExcalidrawElementData => element != null);
}

// An interview keeps every event's snapshot so the replay can show the board as it stood at any moment;
// a plain recording keeps one in ten to stay small.
function compactEvents(events: InternalInteractionEvent[], keepEverySnapshot = false): InteractionEvent[] {
  const EPHEMERAL_WINDOW_MS = 2000;
  const created = new Map<string, { index: number; elapsedMs: number; hadText: boolean }>();
  const removed = new Set<number>();

  for (let i = 0; i < events.length; i++) {
    const event = events[i];

    if (event.action === "element_created" && event.elementId) {
      const text = String(event.snapshot?.text ?? "");
      created.set(event.elementId, {
        index: i,
        elapsedMs: event.elapsedMs,
        hadText: text.length > 0,
      });
      continue;
    }

    if (event.action === "text_edited" && event.elementId) {
      const info = created.get(event.elementId);
      if (info) {
        info.hadText = true;
      }
      continue;
    }

    if (event.action === "element_deleted" && event.elementId) {
      const info = created.get(event.elementId);
      if (
        info &&
        !info.hadText &&
        event.elapsedMs - info.elapsedMs <= EPHEMERAL_WINDOW_MS
      ) {
        removed.add(info.index);
        removed.add(i);
      }
      created.delete(event.elementId);
      continue;
    }
  }

  const filtered = events.filter((_, i) => !removed.has(i));

  return filtered.map((event, index) => {
    const { changes: _changes, snapshot, ...recordedEvent } = event;
    const seq = index + 1;
    const shouldKeepSnapshot = keepEverySnapshot || seq === 1 || seq % SNAPSHOT_INTERVAL === 0;

    return {
      ...recordedEvent,
      seq,
      ...(shouldKeepSnapshot && snapshot
        ? { snapshot: sanitizeRecordingValue(snapshot) as Record<string, unknown> }
        : {}),
    };
  });
}

/** Two recordings as one file; when they cannot be joined as streams they stay back to back, as MediaRecorder wrote them. */
async function joinAudio(first: Blob, second: Blob | undefined): Promise<Blob> {
  // The earlier audio can itself hold several recordings back to back, so it goes through the joiner even alone.
  const parts = [new Uint8Array(await first.arrayBuffer())];
  if (second) parts.push(new Uint8Array(await second.arrayBuffer()));
  const joined = joinWebm(...parts);
  return joined ? new Blob([joined as Uint8Array<ArrayBuffer>], { type: first.type }) : new Blob(second ? [first, second] : [first], { type: first.type });
}

export class Recorder {
  private activeSession?: ActiveSession;
  private previousSnapshot?: SceneSnapshot;
  private audioRecorder = new AudioRecorder();
  private stoppedAudio?: Awaited<ReturnType<AudioRecorder["stop"]>>;
  private audioGaps: { startMs: number; endMs: number }[] = [];
  private audioSuspendedAtMs?: number;
  // Interview draft: audio recorded before an interruption, the pieces recorded since the last draft save, and where the saved audio reaches.
  private priorAudio?: Blob;
  private pendingAudio: Blob[] = [];
  private audioSavedMs = 0;
  private resumes: { atMs: number; resumedAt: string }[] = [];

  get sessionId() {
    return this.activeSession?.sessionId;
  }

  get startedAtMs() {
    return this.activeSession?.startedAtMs;
  }

  get totalPausedMs() {
    if (!this.activeSession) return 0;
    const currentPauseMs = this.activeSession.pausedAtMs ? Date.now() - this.activeSession.pausedAtMs : 0;
    return this.activeSession.totalPausedMs + currentPauseMs;
  }

  /** Milliseconds on the session clock, which leaves paused time out. */
  elapsedMs() {
    return this.activeSession ? activeElapsedMs(this.activeSession, Date.now()) : 0;
  }

  async start(
    canvasId: string,
    canvasName: string,
    scene: SceneInput,
    enableAudio = false,
    question?: string,
    interview?: InterviewMeta,
  ) {
    const now = Date.now();
    this.stoppedAudio = undefined;
    this.audioGaps = [];
    this.audioSuspendedAtMs = undefined;
    this.priorAudio = undefined;
    this.pendingAudio = [];
    this.audioSavedMs = 0;
    this.resumes = [];
    // Only an interview keeps a draft, so only an interview collects audio pieces for it.
    this.audioRecorder.setOnData(interview ? (blob) => this.pendingAudio.push(blob) : undefined);
    this.activeSession = {
      sessionId: makeId(),
      canvasId,
      canvasName,
      question,
      interview,
      startedAt: new Date(now).toISOString(),
      startedAtMs: now,
      events: [],
      totalPausedMs: 0,
    };
    this.previousSnapshot = snapshot(scene);
    // The question's element can be removed before any event names it, so its id is kept from Start for the judge.
    if (interview && scene.elements.some((el) => el.id === QUESTION_ELEMENT_ID)) {
      this.activeSession.events.push({
        seq: 1,
        action: "question_generated",
        summary: "Question placed on the board",
        elementId: QUESTION_ELEMENT_ID,
        timestamp: new Date(now).toISOString(),
        elapsedMs: 0,
      });
    }

    if (enableAudio) {
      try {
        await this.audioRecorder.start();
      } catch {
        if (this.activeSession) {
          this.activeSession.audioFailed = true;
        }
      }
    }

    return this.activeSession;
  }

  /** Takes the audio recorded since the last call. A caller that fails to keep it hands it back with requeueAudio. */
  takePendingAudio() {
    const blobs = this.pendingAudio;
    const previousSavedMs = this.audioSavedMs;
    this.pendingAudio = [];
    const atMs = this.elapsedMs();
    if (blobs.length > 0) this.audioSavedMs = atMs;
    return { blobs, atMs, previousSavedMs };
  }

  requeueAudio(taken: ReturnType<Recorder["takePendingAudio"]>) {
    this.pendingAudio = [...taken.blobs, ...this.pendingAudio];
    this.audioSavedMs = taken.previousSavedMs;
  }

  /** The running interview as a draft, or undefined when no interview is being recorded. */
  draftSnapshot(parts: { messages: ChatbotMessage[]; captions: SpeakCaption[] }): InterviewDraft | undefined {
    const session = this.activeSession;
    if (!session?.interview) return undefined;
    const mimeType = this.audioRecorder.mimeType ?? this.priorAudio?.type;
    const hasAudio = this.priorAudio !== undefined || this.audioRecorder.isRecording || this.audioRecorder.isPaused;
    return {
      draftVersion: INTERVIEW_DRAFT_VERSION,
      savedAt: new Date().toISOString(),
      sessionId: session.sessionId,
      canvasId: session.canvasId,
      canvasName: session.canvasName,
      ...(session.question !== undefined ? { question: session.question } : {}),
      interview: session.interview,
      startedAt: session.startedAt,
      elapsedMs: this.elapsedMs(),
      events: session.events as DraftEvent[],
      audioGaps: this.audioGaps,
      ...(this.audioSuspendedAtMs !== undefined ? { openAudioGapStartMs: this.audioSuspendedAtMs } : {}),
      audio: hasAudio ? { mimeType: mimeType ?? "audio/webm", savedMs: this.audioSavedMs } : null,
      resumes: this.resumes,
      messages: parts.messages,
      captions: parts.captions,
    };
  }

  /**
   * Continues an interrupted interview from its draft. The session clock picks up where the draft left off, so the
   * time the app was closed counts for nothing; audio recorded before the interruption is kept and new audio follows it.
   */
  async restoreInterview(draft: InterviewDraft, scene: SceneInput, priorAudio: Blob | null, enableAudio: boolean) {
    const now = Date.now();
    this.stoppedAudio = undefined;
    this.priorAudio = priorAudio ?? undefined;
    this.pendingAudio = [];
    this.audioSavedMs = draft.elapsedMs;
    this.audioGaps = [...draft.audioGaps];
    const gap = priorAudio ? resumeAudioGap(draft) : undefined;
    if (gap) this.audioGaps.push(gap);
    this.audioSuspendedAtMs = undefined;
    this.resumes = [...draft.resumes, { atMs: draft.elapsedMs, resumedAt: new Date(now).toISOString() }];
    this.audioRecorder.setOnData((blob) => this.pendingAudio.push(blob));
    this.activeSession = {
      sessionId: draft.sessionId,
      canvasId: draft.canvasId,
      canvasName: draft.canvasName,
      question: draft.question,
      interview: draft.interview,
      startedAt: draft.startedAt,
      startedAtMs: now - draft.elapsedMs,
      events: [...draft.events] as InternalInteractionEvent[],
      totalPausedMs: 0,
    };
    this.previousSnapshot = snapshot(scene);
    if (enableAudio) {
      try {
        await this.audioRecorder.start();
        // Nothing was recorded before the interruption, so the new audio starts at the resume point and everything
        // before it is a gap; otherwise it would map to session time 0.
        if (!priorAudio && draft.elapsedMs > 0) this.audioGaps = [{ startMs: 0, endMs: draft.elapsedMs }];
      } catch {
        this.activeSession.audioFailed = true;
      }
    }
    return this.activeSession;
  }

  recordChange(scene: SceneInput) {
    const currentSnapshot = snapshot(scene);
    if (!this.activeSession || this.activeSession.pausedAtMs) {
      this.previousSnapshot = currentSnapshot;
      return [];
    }

    const drafts = diffSnapshots(this.previousSnapshot, currentSnapshot);
    const now = Date.now();
    const nextEvents = drafts.map<InternalInteractionEvent>((draft, index) => ({
      ...draft,
      seq: this.activeSession!.events.length + index + 1,
      timestamp: new Date(now).toISOString(),
      elapsedMs: activeElapsedMs(this.activeSession!, now),
    }));

    this.activeSession.events = coalesceInteractionEvents([
      ...this.activeSession.events,
      ...nextEvents,
    ]);
    this.previousSnapshot = currentSnapshot;
    return this.activeSession.events;
  }

  pause(): void {
    if (!this.activeSession || this.activeSession.pausedAtMs) return;
    this.activeSession.pausedAtMs = Date.now();
    this.audioRecorder.pause();
  }

  resume(): void {
    if (!this.activeSession || !this.activeSession.pausedAtMs) return;
    this.activeSession.totalPausedMs += Date.now() - this.activeSession.pausedAtMs;
    this.activeSession.pausedAtMs = undefined;
    if (this.audioSuspendedAtMs === undefined) this.audioRecorder.resume();
  }

  /** Stops the microphone recording for a while (a Speak session) while the board and chat keep recording. */
  suspendAudio(): void {
    if (!this.activeSession || this.audioSuspendedAtMs !== undefined) return;
    if (!this.audioRecorder.isRecording && !this.audioRecorder.isPaused) return;
    // Noted even when the toolbar already paused the audio, so Resume cannot reopen the microphone during Speak.
    this.audioSuspendedAtMs = this.elapsedMs();
    if (this.audioRecorder.isRecording) this.audioRecorder.pause();
  }

  resumeAudio(): void {
    if (this.audioSuspendedAtMs === undefined) return;
    this.audioGaps.push({ startMs: this.audioSuspendedAtMs, endMs: this.elapsedMs() });
    this.audioSuspendedAtMs = undefined;
    if (this.activeSession && !this.activeSession.pausedAtMs) this.audioRecorder.resume();
  }

  recordCustomEvent(action: RecordedAction, summary: string): void {
    if (!this.activeSession) return;
    const now = Date.now();
    this.activeSession.events.push({
      seq: this.activeSession.events.length + 1,
      action,
      summary,
      timestamp: new Date(now).toISOString(),
      elapsedMs: activeElapsedMs(this.activeSession, now),
    });
  }

  /** extras are merged into the session before it is saved, so an interview is written once. */
  async stop(scene: SceneInput, extras?: Partial<RecordingSession>) {
    if (!this.activeSession) {
      return undefined;
    }

    // An interview with nothing drawn is still an interview: it has a transcript and gets feedback.
    if (this.activeSession.events.length === 0 && !this.activeSession.interview) {
      this.activeSession = undefined;
      this.previousSnapshot = snapshot(scene);
      return undefined;
    }

    // The audio recorder can only be stopped once, so a retry after a failed save reuses what it returned.
    if (!this.stoppedAudio && (this.audioRecorder.isRecording || this.audioRecorder.isPaused)) {
      this.stoppedAudio = await this.audioRecorder.stop();
    }
    // A Speak session still open at End counts as a gap up to End.
    this.resumeAudio();
    // Audio recorded before an interruption comes first; the recordings are joined into one stream so a player goes past the join.
    const audioBlob = this.priorAudio ? await joinAudio(this.priorAudio, this.stoppedAudio?.blob) : this.stoppedAudio?.blob;
    const audioChunks = this.stoppedAudio?.chunks;

    const endedAtMs = Date.now();
    const pausedMs = this.activeSession.pausedAtMs
      ? endedAtMs - this.activeSession.pausedAtMs
      : 0;
    const totalPausedMs = this.activeSession.totalPausedMs + pausedMs;
    const events = compactEvents(this.activeSession.events, Boolean(this.activeSession.interview));
    const session: RecordingSession & { audioBlob?: Blob; audioChunks?: AudioChunk[] } = {
      schemaVersion: RECORDING_SCHEMA_VERSION,
      app: "system-design-ai",
      sessionId: this.activeSession.sessionId,
      canvasId: this.activeSession.canvasId,
      canvasName: this.activeSession.canvasName,
      question: this.activeSession.question,
      startedAt: this.activeSession.startedAt,
      endedAt: new Date(endedAtMs).toISOString(),
      durationMs: endedAtMs - this.activeSession.startedAtMs - totalPausedMs,
      eventCount: events.length,
      events,
      finalScene: {
        elements: compactSceneElements(scene.elements),
        appState: {
          viewBackgroundColor: String(
            scene.appState?.viewBackgroundColor ||
              (scene.appState?.theme === "dark" ? "#121212" : "#ffffff"),
          ),
          theme: String(scene.appState?.theme || "light"),
        },
      },
      hasAudio: Boolean(audioBlob),
      audioMimeType: audioBlob?.type,
      ...(this.audioGaps.length > 0 ? { audioGaps: this.audioGaps } : {}),
      ...(this.resumes.length > 0 ? { resumes: this.resumes } : {}),
      ...(this.activeSession.interview
        ? { kind: "interview" as const, interview: this.activeSession.interview }
        : {}),
      ...extras,
    };

    const { audioBlob: _blob, audioChunks: _chunks, ...sessionForSave } = session;
    // The active session is the only copy of the interview until this write succeeds; a failure leaves it for a retry.
    await saveRecording(session.canvasId, sessionForSave);
    this.activeSession = undefined;
    this.stoppedAudio = undefined;
    this.previousSnapshot = snapshot(scene);

    if (audioBlob) {
      session.audioBlob = audioBlob;
    }
    if (audioChunks) {
      session.audioChunks = audioChunks;
    }
    return session;
  }
}
