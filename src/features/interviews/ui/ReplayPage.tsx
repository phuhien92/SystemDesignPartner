import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { ArrowLeft, GraduationCap, Pause, Play } from "lucide-react";
import { exportToCanvas, restoreElements } from "@excalidraw/excalidraw";
import type { RecordingSession } from "../../../entities/recording/model/types";
import { Button } from "../../../shared/components/ui/button";
import { boardAt, clampReplayMs, replayDurationMs, transcriptAt } from "../model/replay";
import { formatClock } from "../model/transcript";

type ReplayPageProps = {
  session: RecordingSession;
  startAtMs: number;
  onBack: () => void;
  /** Absent while the tutor panel is open; the panel has its own close. */
  onOpenTutor?: () => void;
  /** Where the replay stands, for a question asked from here. A ref, so playback never re-renders the page around it. */
  positionRef?: MutableRefObject<number | undefined>;
};

const TICK_MS = 100;

function useBoardImage(session: RecordingSession, atMs: number): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const elements = useMemo(() => boardAt(session, atMs), [session, atMs]);
  const theme = session.finalScene.appState?.theme === "dark" ? "dark" : "light";
  const background = String(session.finalScene.appState?.viewBackgroundColor || "#ffffff");

  useEffect(() => {
    if (elements.length === 0) {
      setUrl(null);
      return;
    }
    let live = true;
    void (async () => {
      try {
        const restored = restoreElements(elements as unknown as Parameters<typeof restoreElements>[0], null);
        const canvas = await exportToCanvas({
          elements: restored as unknown as Parameters<typeof exportToCanvas>[0]["elements"],
          appState: { viewBackgroundColor: background, theme, exportBackground: true },
          files: null,
          exportPadding: 20,
        });
        if (live) setUrl(canvas.toDataURL());
      } catch {
        if (live) setUrl(null);
      }
    })();
    return () => {
      live = false;
    };
  }, [elements, theme, background]);
  return url;
}

export function ReplayPage({ session, startAtMs, onBack, onOpenTutor, positionRef }: ReplayPageProps) {
  const duration = replayDurationMs(session);
  const [atMs, setAtMs] = useState(() => clampReplayMs(session, startAtMs));
  const [playing, setPlaying] = useState(false);
  const board = useBoardImage(session, atMs);
  const { turns, currentIndex } = useMemo(() => transcriptAt(session, atMs), [session, atMs]);
  const listRef = useRef<HTMLOListElement>(null);
  const atMsRef = useRef(atMs);
  atMsRef.current = atMs;

  useEffect(() => {
    setAtMs(clampReplayMs(session, startAtMs));
    setPlaying(false);
  }, [session, startAtMs]);

  useEffect(() => {
    if (positionRef) positionRef.current = atMs;
  }, [positionRef, atMs]);

  useEffect(() => {
    if (!positionRef) return;
    return () => {
      positionRef.current = undefined;
    };
  }, [positionRef]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const next = atMsRef.current + (now - last);
      last = now;
      if (next >= duration) {
        setAtMs(duration);
        setPlaying(false);
      } else {
        setAtMs(next);
      }
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [playing, duration]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [currentIndex]);

  const toggle = () => {
    if (!playing && atMs >= duration) setAtMs(0);
    setPlaying((p) => !p);
  };

  const title = session.interview?.questionTitle ?? session.canvasName;
  return (
    <div className="practice-screen" role="region" aria-label="Interview replay">
      <div className="practice-page replay-page">
        <div className="feedback-back">
          <Button type="button" variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden="true" /> Back to feedback
          </Button>
        </div>
        <header className="practice-header">
          <div>
            <h1 className="practice-title">{title}</h1>
            <p className="practice-meta">Replay · the clock leaves out paused time</p>
          </div>
          {onOpenTutor && (
            <Button type="button" variant="outline" size="sm" className="tutor-toggle" onClick={onOpenTutor}>
              <GraduationCap size={14} aria-hidden="true" /> Tutor
            </Button>
          )}
        </header>

        <div className="replay-body">
          <section className="replay-board" aria-label={`Whiteboard at ${formatClock(atMs)}`}>
            <p className="practice-meta">Whiteboard at {formatClock(atMs)}</p>
            <div className="replay-board-frame">
              {board ? <img src={board} alt={`The whiteboard at ${formatClock(atMs)}`} /> : <p className="practice-meta">Nothing on the board yet.</p>}
            </div>
          </section>
          <section className="replay-transcript" aria-label="Transcript">
            <p className="practice-meta">Transcript</p>
            {turns.length === 0 ? (
              <p className="practice-meta">Nobody has spoken yet.</p>
            ) : (
              <ol ref={listRef} className="replay-turns">
                {turns.map((t, i) => (
                  <li key={i} className={i === currentIndex ? "is-current" : undefined}>
                    <button type="button" className="replay-turn" onClick={() => setAtMs(clampReplayMs(session, t.startMs))}>
                      <span className="replay-turn-who">{t.role === "user" ? "You" : "Interviewer"}</span>
                      <span className="replay-turn-time">{formatClock(t.startMs)}</span>
                      <span className="replay-turn-text">{t.text}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        <div className="replay-controls">
          <Button type="button" variant="outline" size="sm" onClick={toggle} aria-label={playing ? "Pause replay" : "Play replay"}>
            {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          </Button>
          <span className="replay-time" aria-live="off">
            {formatClock(atMs)} / {formatClock(duration)}
          </span>
          <input
            type="range"
            className="replay-slider"
            min={0}
            max={duration}
            step={100}
            value={Math.round(atMs)}
            aria-label="Replay position"
            onChange={(e) => {
              setPlaying(false);
              setAtMs(Number(e.target.value));
            }}
          />
        </div>
      </div>
    </div>
  );
}
