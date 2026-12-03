import { formatClock } from "../../interviews/model/transcript";

/** The replay moment a question was asked at, for the message's meta line; undefined outside the replay. */
export function tutorMessageDetail(atMs: number | undefined): string | undefined {
  return atMs === undefined ? undefined : `at ${formatClock(atMs)} in the replay`;
}
