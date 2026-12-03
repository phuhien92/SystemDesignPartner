import type { OrbState } from "./orbState";

// Eye geometry in the 64-unit orb box. Values come from the approved orb_eyes spec.
export const EYE_CX = [23, 41] as const;
export const EYE_CY = 29;
export const EYE = { openW: 9, openH: 9, closedW: 11, closedH: 3.2, arcAmp: 6 } as const;
export const GLANCE_HOLD_MS = 1200;
export const GLANCE_GAZE = { x: -5, y: -4.5 } as const;
export const BLINK_MS = 208;
export const SLOW_BLINK_MS = 600;
export const STARTLE_MS = 300;
const LOOP_MS = 1400;
const SWEEP_MS = 2800;

export type EyePose = {
  open: [number, number];
  arc: number;
  gx: number;
  gy: number;
  scale: number;
  // Orb-wide vertical offset from the nod and the bob.
  dy: number;
};

type Base = { open: [number, number]; arc: number; gx: number; gy: number; scale: number };

const BASE: Record<OrbState, Base> = {
  off: { open: [0, 0], arc: 0, gx: 0, gy: 3, scale: 1 },
  connecting: { open: [0.5, 0.5], arc: 0, gx: 0, gy: 1, scale: 1 },
  listening: { open: [1, 1], arc: 0, gx: 0, gy: 0, scale: 1 },
  you: { open: [1, 1], arc: 0, gx: 0, gy: -1, scale: 1.18 },
  thinking: { open: [0.85, 0.7], arc: 0, gx: 5, gy: -6, scale: 0.95 },
  interviewer: { open: [1, 1], arc: 1, gx: 0, gy: -1, scale: 1 },
  muted: { open: [0.4, 0.4], arc: 0, gx: 0, gy: 4, scale: 1 },
};

// Blink windows in ms between blinks; states without one never blink.
export const BLINK_GAP: Partial<Record<OrbState, { gap: [number, number]; ms: number }>> = {
  listening: { gap: [2000, 5000], ms: BLINK_MS },
  you: { gap: [4000, 6000], ms: SLOW_BLINK_MS },
};

// reduced: loops sit on their first frame, so nothing nods, drifts or sweeps; the drawing glance still
// applies, as an instant cut.
export function eyePose(state: OrbState, tMs: number, opts: { reduced: boolean; glancing: boolean }): EyePose {
  const b = BASE[state];
  const pose: EyePose = { open: [...b.open], arc: b.arc, gx: b.gx, gy: b.gy, scale: b.scale, dy: 0 };
  if (!opts.reduced) {
    const sine = (period: number) => Math.sin((2 * Math.PI * tMs) / period);
    if (state === "connecting") pose.gx = 3.5 * sine(SWEEP_MS);
    if (state === "thinking") pose.gx += 1.2 * sine(SWEEP_MS);
    if (state === "you") pose.dy = 1.5 * (0.5 - 0.5 * Math.cos((2 * Math.PI * tMs) / LOOP_MS));
    if (state === "interviewer") pose.dy = -1 * (0.5 - 0.5 * Math.cos((2 * Math.PI * tMs) / LOOP_MS));
  }
  if (opts.glancing && (state === "listening" || state === "you")) {
    pose.gx = GLANCE_GAZE.x;
    pose.gy = GLANCE_GAZE.y;
  }
  return pose;
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

// Width and height of one eye. The pose scale applies to the open size only, so a shut lid keeps the specified
// closed size whatever the pose. The startle pulse enlarges what is showing, an open dot or an arc, but not a
// shut lid.
export function eyeSize(open: number, arc: number, scale: number, pulse = 1): { w: number; h: number } {
  return {
    w: lerp(lerp(EYE.closedW, EYE.openW * scale * pulse, open), EYE.closedW * pulse, arc),
    h: lerp(lerp(EYE.closedH, EYE.openH * scale * pulse, open), EYE.closedH * pulse, arc),
  };
}

// 0 = shut, 1 = open. A blink closes over the first 40% of its length and reopens over the remaining 60%.
export function blinkOpenness(sinceMs: number, durationMs: number): number {
  if (sinceMs < 0 || sinceMs >= durationMs) return 1;
  const closeMs = durationMs * 0.4;
  return sinceMs < closeMs ? 1 - sinceMs / closeMs : (sinceMs - closeMs) / (durationMs - closeMs);
}

// 1 at the cut-in, easing back to 0 over the startle.
export function startleAmount(sinceMs: number): number {
  return sinceMs < 0 || sinceMs >= STARTLE_MS ? 0 : 1 - sinceMs / STARTLE_MS;
}
