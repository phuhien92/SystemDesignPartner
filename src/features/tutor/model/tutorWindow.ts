import type { TutorThread } from "./types";

/**
 * How the open tutor sits in the window. Minimizing keeps `expanded`, so Restore brings back the size the tutor had.
 */
export type TutorWindow = { expanded: boolean; minimized: boolean };

export const TUTOR_DOCKED: TutorWindow = { expanded: false, minimized: false };

/**
 * What the open tutor does to the feedback or replay page under it. Docked, the page narrows beside it; expanded, it
 * covers the page, which must not take focus behind it; minimized to a bar, the page has its full width and focus.
 */
export function pageBesideTutor(state: TutorWindow): { narrowed: boolean; inert: boolean } {
  return { narrowed: !state.minimized, inert: state.expanded && !state.minimized };
}

/** The word the minimized bar shows, given how many messages the thread had when it was minimized. */
export function minimizedTutorStatus(thread: TutorThread, messagesWhenMinimized: number): string | undefined {
  if (thread.status === "thinking") return "Thinking";
  if (thread.status === "error") return "Could not answer";
  if (thread.messages.length > messagesWhenMinimized) return "New answer";
  return undefined;
}
