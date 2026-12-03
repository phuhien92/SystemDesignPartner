import { useCallback, useRef, useState } from "react";
import type { JudgeReport, RecordingSession } from "../../../entities/recording";
import { askTutor } from "../lib/askTutor";
import type { TutorMessage, TutorThread } from "./types";

const EMPTY: TutorThread = { messages: [], status: "idle" };

const keyOf = (session: RecordingSession) => `${session.canvasId}/${session.sessionId}`;

/**
 * One conversation per interview, kept in memory while the app is open (never saved). An answer lands in the
 * conversation it was asked in, whichever interview is on screen when it arrives.
 */
export function useTutor(options: { apiKey: string; model: string }) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [threads, setThreads] = useState<Record<string, TutorThread>>({});
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  // State updates land a render later; this stops a double press from sending the same question twice.
  const inFlight = useRef(new Set<string>());

  const run = useCallback(async (key: string, session: RecordingSession, report: JudgeReport | undefined, messages: TutorMessage[]) => {
    inFlight.current.add(key);
    setThreads((t) => ({ ...t, [key]: { messages, status: "thinking" } }));
    try {
      const { apiKey, model } = optionsRef.current;
      const answer = await askTutor(apiKey, model, session, report, messages);
      setThreads((t) => ({ ...t, [key]: { messages: [...messages, { role: "assistant", text: answer }], status: "idle" } }));
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      setThreads((t) => ({ ...t, [key]: { messages, status: "error", error } }));
    } finally {
      inFlight.current.delete(key);
    }
  }, []);

  const ask = useCallback(
    (session: RecordingSession, report: JudgeReport | undefined, text: string, atMs?: number) => {
      const key = keyOf(session);
      if (inFlight.current.has(key)) return;
      const current = threadsRef.current[key] ?? EMPTY;
      const question: TutorMessage = { role: "user", text, ...(atMs !== undefined ? { atMs: Math.round(atMs) } : {}) };
      void run(key, session, report, [...current.messages, question]);
    },
    [run],
  );

  // After a failure the question is still the last message, so a retry asks it again as it was.
  const retry = useCallback(
    (session: RecordingSession, report: JudgeReport | undefined) => {
      const key = keyOf(session);
      const current = threadsRef.current[key];
      if (!current || current.status !== "error" || inFlight.current.has(key)) return;
      void run(key, session, report, current.messages);
    },
    [run],
  );

  const clear = useCallback((session: RecordingSession) => {
    const key = keyOf(session);
    if (inFlight.current.has(key)) return;
    setThreads((t) => {
      const { [key]: _cleared, ...rest } = t;
      return rest;
    });
  }, []);

  const threadFor = useCallback((session: RecordingSession) => threads[keyOf(session)] ?? EMPTY, [threads]);

  return { threadFor, ask, retry, clear };
}
