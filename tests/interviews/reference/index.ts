import { readFileSync } from "node:fs";
import type { HireDecision, InterviewLevel } from "../../../src/entities/interview/model/types";
import type { RecordingSession } from "../../../src/entities/recording/model/types";

// The frozen reference interviews. practice-N.json is what a judge sees (neutral names, no answers); expected.json is
// the hand-set answer key, read only by tests and scripts/judge-consistency.ts, never sent to a model.

export type Reference = {
  id: string;
  label: string;
  level: InterviewLevel;
  /** Check ids a careful human would tick. */
  met: string[];
  /** Subset of `met` the candidate reached only after an interviewer hint. */
  hinted: string[];
  scores: number[];
  decision: HireDecision;
  session: RecordingSession;
};

const read = (name: string) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));

export const REFERENCES: Reference[] = (read("expected.json") as Omit<Reference, "session">[]).map((e) => ({
  ...e,
  session: read(`${e.id}.json`) as RecordingSession,
}));
