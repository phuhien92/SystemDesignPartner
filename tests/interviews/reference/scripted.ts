import { CHECKLIST } from "../../../src/features/interviews/model/checklist";
import type { Chat } from "../../../src/features/judge/lib/runJudge";
import type { Reference } from "./index";

// A stand-in for the Judge model that answers the checklist from a reference's hand-set checks.

export const writeup = {
  summary: "The checklist decided it.",
  takeaways: [{ title: "Flow", detail: "Drawn first.", moments: [] }],
  doDifferently: [{ title: "Numbers", whatHappened: "None.", example: "1,200 a second.", drill: "Redo.", moments: [] }],
  keepDoing: [{ title: "Board", detail: "Clear.", moments: [] }],
};

export const firstSaid = (ref: Reference) => ref.session.transcript!.find((t) => t.role === "user")!;

export type Seen = { temperatures: number[]; calls: number };

/** A model that answers the checklist from a reference's hand-set checks, quoting a real candidate line. */
export function scriptedModel(ref: Reference, flip: (run: number, id: string) => boolean = () => false): { chat: Chat; seen: Seen } {
  let run = 0;
  const seen: Seen = { temperatures: [], calls: 0 };
  const quote = firstSaid(ref).text;
  const chat: Chat = async (_k, _m, messages, options) => {
    seen.calls++;
    if (!messages[0].content.includes("against a checklist")) return JSON.stringify(writeup);
    seen.temperatures.push(options.temperature);
    const mine = run++;
    return JSON.stringify({
      checks: CHECKLIST.map((c) => {
        const met = ref.met.includes(c.id) !== flip(mine, c.id);
        return { id: c.id, quote: met ? quote : "", at: "", hinted: met && ref.hinted.includes(c.id), met };
      }),
    });
  };
  return { chat, seen };
}

