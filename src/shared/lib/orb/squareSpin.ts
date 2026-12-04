import type { OrbState } from "./orbState";

// Values come from the approved orb motion plan (the corner bot's two glass squares turning in opposite directions).
export const REST_TURN_MS = 15_000;
export const OUTER_START_DEG = 12;
export const INNER_START_DEG = 57;
export const SPEED_EASE_MS = 600;
export const SWELL = 0.04;
export const SWELL_CYCLE_MS = 1400;
export const SWELL_EASE_MS = 300;

// Turn speed as a multiple of the resting speed (one turn per REST_TURN_MS). Before the start the squares drift
// slowly; muted they hold still. Both talking states turn fastest.
export const SPEED: Record<OrbState, number> = {
  off: 0.2,
  connecting: 1.5,
  listening: 1,
  thinking: 1.75,
  interviewer: 5,
  you: 5,
  muted: 0,
};

export type SpinPose = {
  // Degrees clockwise. The inner square turns the other way: its angle falls from INNER_START_DEG.
  outer: number;
  inner: number;
  speed: number;
  swell: number;
};

export const REST_POSE: SpinPose = { outer: OUTER_START_DEG, inner: INNER_START_DEG, speed: 0, swell: 0 };

export function swells(state: OrbState): boolean {
  return state === "interviewer" || state === "you";
}

// Speed and swell ease toward the state's targets, so a change of state never jumps.
export function stepSpin(pose: SpinPose, state: OrbState, dtMs: number): SpinPose {
  const speed = pose.speed + (SPEED[state] - pose.speed) * (1 - Math.exp(-dtMs / SPEED_EASE_MS));
  const swell = pose.swell + ((swells(state) ? 1 : 0) - pose.swell) * (1 - Math.exp(-dtMs / SWELL_EASE_MS));
  const turn = (360 * speed * dtMs) / REST_TURN_MS;
  return { outer: pose.outer + turn, inner: pose.inner - turn, speed, swell };
}

// Scale of the squares: 1 at rest, up to 1 + SWELL at the top of each cycle while someone talks. tMs is the
// session clock; the cycle is the eyes' 1.4 s nod.
export function swellScale(swell: number, tMs: number): number {
  return 1 + SWELL * swell * (0.5 - 0.5 * Math.cos((2 * Math.PI * tMs) / SWELL_CYCLE_MS));
}

export function isSettled(pose: SpinPose, state: OrbState): boolean {
  return SPEED[state] === 0 && pose.speed < 0.001 && pose.swell < 0.001;
}
