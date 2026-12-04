import { useCallback, useRef, useState } from "react";
import type { JudgeReport, RecordingSession } from "../../../entities/recording";
import { askTutor } from "../lib/askTutor";
import type { TutorMessage, TutorThread } from "./types";

const EMPTY: TutorThread = { messages: [], status: "idle" };

const keyOf = (session: RecordingSession) => `${session.canvasId}/${session.sessionId}`;

/** What one open panel needs to run an interview's conversation on Keen's chat. */
export type TutorChat = {
  /** Marks the panel as the one showing this conversation; detach marks it gone. */
  attach: () => { token: symbol; detach: () => void };
  /** Records the messages Keen's chat holds, so the conversation outlives the panel. */
  sync: (messages: TutorMessage[]) => void;
  /** Asks the tutor. Stop on the chat cancels the request through the signal. */
  answer: (messages: TutorMessage[], signal: AbortSignal, token: symbol) => Promise<string>;
};

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/**
 * One conversation per interview, kept in memory while the app is open (never saved). An answer lands in the
 * conversation it was asked in, whichever interview is on screen when it arrives.
 */
export function useTutor(options: { apiKey: string; model: string }) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [threads, setThreads] = useState<Record<string, TutorThread>>({});
  // The panel now showing each conversation. Keen's chat cancels a request when its panel goes away, but that is not
  // a Stop: the question still gets its answer, recorded in the conversation. Only a cancel made while the panel
  // shows the conversation is a Stop.
  const shown = useRef(new Map<string, symbol>());

  const chatFor = useCallback((session: RecordingSession, report: JudgeReport | undefined): TutorChat => {
    const key = keyOf(session);
    const patch = (change: (t: TutorThread) => TutorThread) => setThreads((all) => ({ ...all, [key]: change(all[key] ?? EMPTY) }));
    return {
      attach: () => {
        const token = Symbol(key);
        shown.current.set(key, token);
        return {
          token,
          detach: () => {
            if (shown.current.get(key) === token) shown.current.delete(key);
          },
        };
      },
      sync: (messages) => patch((t) => ({ ...t, messages })),
      answer: async (messages, signal, token) => {
        const request = new AbortController();
        signal.addEventListener("abort", () => {
          if (shown.current.get(key) === token) request.abort();
        });
        patch((t) => ({ ...t, messages, status: "thinking", error: undefined }));
        try {
          const { apiKey, model } = optionsRef.current;
          const text = await askTutor(apiKey, model, session, report, messages, request.signal);
          const orphaned = signal.aborted && !request.signal.aborted;
          patch((t) => (orphaned ? { messages: [...messages, { role: "assistant", text }], status: "idle" } : { ...t, status: "idle" }));
          return text;
        } catch (e) {
          patch((t) => (isAbort(e) ? { ...t, status: "idle" } : { ...t, status: "error", error: e instanceof Error ? e.message : String(e) }));
          throw e;
        }
      },
    };
  }, []);

  const clear = useCallback((session: RecordingSession) => {
    const key = keyOf(session);
    setThreads((t) => {
      const { [key]: _cleared, ...rest } = t;
      return rest;
    });
  }, []);

  const threadFor = useCallback((session: RecordingSession) => threads[keyOf(session)] ?? EMPTY, [threads]);

  return { threadFor, chatFor, clear };
}
