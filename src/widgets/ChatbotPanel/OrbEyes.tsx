import { useEffect, useRef, useState, type MutableRefObject } from "react";
import {
  BLINK_GAP,
  EYE,
  EYE_CX,
  EYE_CY,
  GLANCE_HOLD_MS,
  blinkOpenness,
  eyePose,
  startleAmount,
  type EyePose,
} from "../../shared/lib/orb/eyePose";
import type { OrbState } from "../../shared/lib/orb/orbState";

type Props = {
  state: OrbState;
  // The loop runs only while the session is connecting or live.
  active: boolean;
  // Date.now() of the newest canvas edit, or 0. A ref, so a stroke never re-renders the editor.
  canvasEditedAtRef: MutableRefObject<number>;
  // Date.now() of the newest interruption of the interviewer, or 0.
  cutInAt: number;
};

const SMOOTHING_MS = 50;
const STARTLE_SCALE = 0.25;
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia(REDUCED_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(REDUCED_QUERY);
    const onChange = () => setReduced(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

// Each eye is one stroked path whose round-capped stroke is the eye's height. A dot is a zero-length line,
// a closed eye a short line, and an arc the same path bent, so every state morphs into the next.
export function OrbEyes({ state, active, canvasEditedAtRef, cutInAt }: Props) {
  const paths = useRef<(SVGPathElement | null)[]>([]);
  const reduced = useReducedMotion();
  // Carried across state changes, so a change continues from the pose on screen.
  const shownRef = useRef<EyePose | null>(null);
  const startleStartRef = useRef<number | null>(null);
  const seenCutInRef = useRef(cutInAt);

  useEffect(() => {
    if (cutInAt === seenCutInRef.current) return;
    seenCutInRef.current = cutInAt;
    if (cutInAt > 0 && !reduced) startleStartRef.current = performance.now();
  }, [cutInAt, reduced]);

  useEffect(() => {
    const blink = reduced ? undefined : BLINK_GAP[state];
    const nextGap = () => (blink ? blink.gap[0] + Math.random() * (blink.gap[1] - blink.gap[0]) : Infinity);
    const t0 = performance.now();
    let nextBlinkAt = t0 + nextGap();
    let last = t0;
    let drawnKey = "";

    const draw = (p: EyePose, blinkK: number) => {
      // A stationary pose, as under reduced motion, is not repainted every frame.
      const key = [...p.open, p.arc, p.gx, p.gy, p.scale, p.dy, blinkK].map((n) => n.toFixed(3)).join();
      if (key === drawnKey) return;
      drawnKey = key;
      EYE_CX.forEach((cx, i) => {
        const open = p.open[i] * blinkK;
        // Scale resizes the eye around its centre; the centres stay at the specified positions.
        const w = lerp(lerp(EYE.closedW, EYE.openW, open), EYE.closedW, p.arc) * p.scale;
        const h = lerp(lerp(EYE.closedH, EYE.openH, open), EYE.closedH, p.arc) * p.scale;
        const x = cx + p.gx;
        const y = EYE_CY + p.gy + p.dy;
        const half = Math.max((w - h) / 2, 0.01);
        // A quadratic's crest sits halfway to its control point, so the control rises 2 x arcAmp above the ends
        // for a crest arcAmp high.
        const endY = y + (EYE.arcAmp / 2) * p.arc * p.scale;
        const controlY = endY - 2 * EYE.arcAmp * p.arc * p.scale;
        const path = paths.current[i];
        if (!path) return;
        path.setAttribute("d", `M${x - half} ${endY} Q${x} ${controlY} ${x + half} ${endY}`);
        path.setAttribute("stroke-width", String(h));
      });
    };

    const goalAt = (now: number) => {
      const glancing = active && Date.now() - canvasEditedAtRef.current < GLANCE_HOLD_MS;
      return eyePose(state, now - t0, { reduced, glancing });
    };

    let frame = 0;
    const tick = (now: number) => {
      const goal = goalAt(now);
      const prev = shownRef.current ?? goal;
      // Reduced motion cuts: the goal is shown at once.
      const k = reduced ? 1 : 1 - Math.exp(-(now - last) / SMOOTHING_MS);
      last = now;
      const shown: EyePose = {
        open: [lerp(prev.open[0], goal.open[0], k), lerp(prev.open[1], goal.open[1], k)],
        arc: lerp(prev.arc, goal.arc, k),
        gx: lerp(prev.gx, goal.gx, k),
        gy: lerp(prev.gy, goal.gy, k),
        scale: lerp(prev.scale, goal.scale, k),
        dy: goal.dy,
      };
      shownRef.current = shown;
      let blinkK = 1;
      if (blink) {
        if (now >= nextBlinkAt + blink.ms) nextBlinkAt = now + nextGap();
        else blinkK = blinkOpenness(now - nextBlinkAt, blink.ms);
      }
      // The startle sits on top of the smoothed pose, so its 300 ms is its own.
      const startle = !reduced && startleStartRef.current !== null ? startleAmount(now - startleStartRef.current) : 0;
      draw({ ...shown, scale: shown.scale * (1 + STARTLE_SCALE * startle) }, blinkK);
      // Once the session has ended the loop runs only until the eyes have settled into their resting pose.
      const settled =
        Math.abs(shown.arc - goal.arc) + Math.abs(shown.gx - goal.gx) + Math.abs(shown.gy - goal.gy) +
          Math.abs(shown.scale - goal.scale) + Math.abs(shown.open[0] - goal.open[0]) + Math.abs(shown.open[1] - goal.open[1]) <
        0.01;
      if (!active && settled && startle === 0) {
        shownRef.current = goal;
        draw(goal, 1);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [state, active, reduced, canvasEditedAtRef]);

  return (
    <svg className="speak-orb-eyes" viewBox="0 0 64 64" aria-hidden="true">
      {EYE_CX.map((cx, i) => (
        <path key={cx} ref={(el) => { paths.current[i] = el; }} />
      ))}
    </svg>
  );
}
