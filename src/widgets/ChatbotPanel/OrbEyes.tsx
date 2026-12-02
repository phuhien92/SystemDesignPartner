import { useEffect, useRef } from "react";
import {
  BLINK_GAP,
  EYE,
  EYE_CX,
  EYE_CY,
  GLANCE_HOLD_MS,
  STARTLE_MS,
  blinkOpenness,
  eyePose,
  type EyePose,
} from "../../shared/lib/orb/eyePose";
import type { OrbState } from "../../shared/lib/orb/orbState";

type Props = {
  state: OrbState;
  // The loop runs only while the session is connecting or live.
  active: boolean;
  // Date.now() of the newest canvas edit, or 0.
  canvasEditedAt: number;
};

const SMOOTHING_MS = 50;
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export function OrbEyes({ state, active, canvasEditedAt }: Props) {
  const rects = useRef<(SVGRectElement | null)[]>([]);
  const arcs = useRef<(SVGPathElement | null)[]>([]);
  const editedRef = useRef(canvasEditedAt);
  editedRef.current = canvasEditedAt;
  const prevState = useRef<OrbState>(state);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // The interviewer was cut off by the candidate: a brief startle.
    const startleUntilBase = !reduced && prevState.current === "interviewer" && state === "you" ? performance.now() + STARTLE_MS : 0;
    prevState.current = state;
    let startleUntil = startleUntilBase;
    const blink = BLINK_GAP[state];
    const nextGap = () => (blink ? blink.gap[0] + Math.random() * (blink.gap[1] - blink.gap[0]) : Infinity);
    const t0 = performance.now();
    let nextBlinkAt = t0 + nextGap();
    let shown: EyePose | null = null;
    let last = t0;

    const draw = (p: EyePose, blinkK: number) => {
      const spread = (cx: number) => 32 + (cx - 32) * p.scale;
      EYE_CX.forEach((cx, i) => {
        const open = p.open[i] * blinkK;
        const w = lerp(EYE.closedW, EYE.openW, open) * p.scale;
        const h = lerp(EYE.closedH, EYE.openH, open) * p.scale;
        const x = spread(cx) + p.gx;
        const y = EYE_CY + p.gy + p.dy;
        const rect = rects.current[i];
        if (rect) {
          rect.setAttribute("x", String(x - w / 2));
          rect.setAttribute("y", String(y - h / 2));
          rect.setAttribute("width", String(w));
          rect.setAttribute("height", String(h));
          rect.setAttribute("rx", String(Math.min(w, h) / 2));
          rect.style.opacity = String(1 - p.arc);
        }
        const arc = arcs.current[i];
        if (arc) {
          const half = (EYE.closedW / 2) * p.scale;
          const top = (EYE.arcAmp / 2) * p.scale;
          arc.setAttribute("d", `M${x - half} ${y + top} Q${x} ${y - top * 3} ${x + half} ${y + top}`);
          arc.style.opacity = String(p.arc);
        }
      });
    };

    if (reduced || !active) {
      draw(eyePose(state, 0, { reduced: true, glancing: false }), 1);
      return;
    }

    let frame = 0;
    const tick = (now: number) => {
      const glancing = Date.now() - editedRef.current < GLANCE_HOLD_MS;
      const target = eyePose(state, now - t0, { reduced: false, glancing });
      if (now < startleUntil) target.scale *= 1.25;
      if (!shown) shown = target;
      const k = 1 - Math.exp(-(now - last) / SMOOTHING_MS);
      last = now;
      shown = {
        open: [lerp(shown.open[0], target.open[0], k), lerp(shown.open[1], target.open[1], k)],
        arc: lerp(shown.arc, target.arc, k),
        gx: lerp(shown.gx, target.gx, k),
        gy: lerp(shown.gy, target.gy, k),
        scale: lerp(shown.scale, target.scale, k),
        dy: target.dy,
      };
      let blinkK = 1;
      if (blink) {
        if (now >= nextBlinkAt + blink.ms) nextBlinkAt = now + nextGap();
        else blinkK = blinkOpenness(now - nextBlinkAt, blink.ms);
      }
      draw(shown, blinkK);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [state, active]);

  return (
    <svg className="speak-orb-eyes" viewBox="0 0 64 64" aria-hidden="true">
      {EYE_CX.map((cx, i) => (
        <g key={cx}>
          <rect ref={(el) => { rects.current[i] = el; }} />
          <path ref={(el) => { arcs.current[i] = el; }} />
        </g>
      ))}
    </svg>
  );
}
