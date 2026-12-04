import { useEffect, useId, useRef } from "react";
import { LOGO_SQUARE_PATH } from "../../shared/components/logoShape";
import type { OrbState } from "../../shared/lib/orb/orbState";
import { INNER_START_DEG, OUTER_START_DEG, REST_POSE, isSettled, stepSpin, swellScale, type SpinPose } from "../../shared/lib/orb/squareSpin";
import { useReducedMotion } from "./OrbEyes";

type Props = { state: OrbState };

// The glass face's two squares, turning in opposite directions. Sits over a GlassFace drawn with squares="none"
// and under any eyes. Under reduced motion no loop runs and the squares hold the logo's 12 and 57 degrees.
export function OrbSquares({ state }: Props) {
  const outerRef = useRef<SVGPathElement>(null);
  const innerRef = useRef<SVGPathElement>(null);
  const groupRef = useRef<SVGGElement>(null);
  // Carried across state changes, so a change continues from the angle and speed on screen.
  const poseRef = useRef<SpinPose>(REST_POSE);
  const reduced = useReducedMotion();
  const glass = `${useId()}-glass`;

  useEffect(() => {
    const paint = (p: SpinPose, tMs: number) => {
      groupRef.current?.setAttribute("transform", `translate(16 16) scale(${swellScale(p.swell, tMs)})`);
      outerRef.current?.setAttribute("transform", `rotate(${p.outer})`);
      innerRef.current?.setAttribute("transform", `rotate(${p.inner})`);
    };
    if (reduced) {
      poseRef.current = REST_POSE;
      paint(REST_POSE, 0);
      return;
    }
    const t0 = performance.now();
    let last = t0;
    let frame = 0;
    const tick = (now: number) => {
      // A long gap, as after the window was hidden, advances one short step rather than a jump.
      const dt = Math.min(now - last, 100);
      last = now;
      poseRef.current = stepSpin(poseRef.current, state, dt);
      paint(poseRef.current, now - t0);
      if (isSettled(poseRef.current, state)) return;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [state, reduced]);

  return (
    <svg className="glass-squares" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={glass} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.36" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0.08" />
        </linearGradient>
      </defs>
      <g ref={groupRef} transform="translate(16 16)">
        {[outerRef, innerRef].map((ref, i) => (
          <path
            key={i}
            ref={ref}
            d={LOGO_SQUARE_PATH}
            transform={`rotate(${i === 0 ? OUTER_START_DEG : INNER_START_DEG})`}
            fill={`url(#${glass})`}
            stroke="#F4F8F7"
            strokeOpacity="0.6"
            strokeWidth="0.9"
          />
        ))}
      </g>
    </svg>
  );
}
