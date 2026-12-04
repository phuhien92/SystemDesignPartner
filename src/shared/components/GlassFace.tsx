import { useId } from "react";
import { LOGO_SQUARE_PATH } from "./logoShape";

// "none" leaves the eyes off, for the speak orb, which draws its own animated eyes on top.
export type GlassFaceGaze = "right" | "left" | "closed" | "none";

type GlassFaceProps = {
  size: number;
  shape: "tile" | "circle";
  gaze?: GlassFaceGaze;
  // "none" leaves the two squares out, for a face whose squares turn in an OrbSquares layer on top.
  squares?: "static" | "none";
};

const EYE_W = 4.2;
const EYE_H = 6.4;
const EYE_Y = 12.2;
const EYE_XS = [16 - 1.7 - EYE_W, 16 + 1.7];

// The logo's face for in-app use: the chat button, the speak orb (glass only; OrbEyes draws its eyes)
// and the empty chat. Decorative
// (aria-hidden); the control that holds it carries the name. Colours and glass match docs/logo.svg,
// which is the one place outside this file the design system allows a gradient.
export function GlassFace({ size, shape, gaze = "right", squares = "static" }: GlassFaceProps) {
  const id = useId();
  const bg = `${id}-bg`;
  const glass = `${id}-glass`;
  return (
    <svg className="glass-face" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={bg} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor="#07130F" />
          <stop offset="0.55" stopColor="#123A33" />
          <stop offset="1" stopColor="#3E8C7C" />
        </linearGradient>
        <linearGradient id={glass} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.36" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0.08" />
        </linearGradient>
      </defs>
      {shape === "tile" ? (
        <rect width="32" height="32" rx="4.4" fill={`url(#${bg})`} />
      ) : (
        <circle cx="16" cy="16" r="16" fill={`url(#${bg})`} />
      )}
      {squares === "static" && [12, 57].map((deg) => (
        <path
          key={deg}
          d={LOGO_SQUARE_PATH}
          transform={`translate(16 16) rotate(${deg})`}
          fill={`url(#${glass})`}
          stroke="#F4F8F7"
          strokeOpacity="0.6"
          strokeWidth="0.9"
        />
      ))}
      {gaze !== "none" && EYE_XS.map((x) =>
        gaze === "closed" ? (
          <rect key={x} x={x} y={EYE_Y + EYE_H * 0.39} width={EYE_W} height={EYE_H * 0.22} rx={EYE_H * 0.11} fill="#F4F8F7" />
        ) : (
          <g key={x}>
            <rect x={x} y={EYE_Y} width={EYE_W} height={EYE_H} rx={EYE_W / 2} fill="#F4F8F7" />
            <rect
              x={gaze === "right" ? x + EYE_W * 0.44 : x + EYE_W * 0.08}
              y={EYE_Y + EYE_H * 0.28}
              width={EYE_W * 0.48}
              height={EYE_H * 0.52}
              rx={EYE_W * 0.24}
              fill="#0E2622"
            />
          </g>
        ),
      )}
    </svg>
  );
}
