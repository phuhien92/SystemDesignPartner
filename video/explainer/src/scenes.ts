import type { SceneSpec } from "./Explainer";

const scrub = Array.from({ length: 14 }, (_, i) => ({ src: `replay-${String(i + 1).padStart(2, "0")}.png`, hold: 7 }));

export const ALL_SCENES: Record<string, SceneSpec> = {
  title: { id: "title", kind: "title", seconds: 3 },
  start: {
    id: "start", kind: "app", seconds: 3.5, caption: "Pick a question and a level",
    shots: [{ src: "start.png", hold: 999 }],
    from: { scale: 1, x: 0.5, y: 0.4 }, to: { scale: 1.22, x: 0.5, y: 0.36 },
  },
  interview: {
    id: "interview", kind: "app", seconds: 9, caption: "Draw your design while the interviewer asks follow-ups",
    shots: [
      { src: "board-empty.png", hold: 18 },
      { src: "chat-1-reply.png", hold: 42 },
      { src: "board-1.png", hold: 24 },
      { src: "board-2.png", hold: 24 },
      { src: "board-3.png", hold: 24 },
      { src: "board-4.png", hold: 24 },
      { src: "chat-2-reply.png", hold: 36 },
      { src: "board-5.png", hold: 30 },
      { src: "chat-3-reply.png", hold: 999 },
    ],
    from: { scale: 1, x: 0.5, y: 0.5 }, to: { scale: 1, x: 0.5, y: 0.5 },
  },
  feedback: {
    id: "feedback", kind: "app", seconds: 4.5, caption: "End it for a hire call from 40 yes-or-no checks",
    shots: [{ src: "ending.png", hold: 22 }, { src: "feedback-top.png", hold: 999 }],
    from: { scale: 1, x: 0.5, y: 0.3 }, to: { scale: 1.2, x: 0.5, y: 0.3 },
  },
  replay: {
    id: "replay", kind: "app", seconds: 3.5, caption: "Replay the board and the transcript",
    shots: scrub,
    cut: true,
    from: { scale: 1.5, x: 0.17, y: 0.55 }, to: { scale: 1.5, x: 0.17, y: 0.55 },
  },
  tutor: {
    id: "tutor", kind: "app", seconds: 3.5, caption: "Ask the tutor what to work on",
    shots: [
      { src: "tutor-typed.png", hold: 16 },
      { src: "tutor-thinking.png", hold: 16 },
      { src: "tutor-answer.png", hold: 999 },
    ],
    from: { scale: 1, x: 1, y: 0 }, to: { scale: 2.06, x: 1, y: 0 },
  },
  end: { id: "end", kind: "end", seconds: 3.5 },
};

export const DEFAULT_ORDER = ["title", "start", "interview", "feedback", "replay", "tutor", "end"];
