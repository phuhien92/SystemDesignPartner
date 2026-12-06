import React from "react";
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";

// SystemDesignPartner's own roles from .unslop-anything/design-system.md (light theme).
const C = {
  bg: "hsl(240 20% 96%)",
  text: "hsl(240 8% 12%)",
  muted: "hsl(240 5% 42%)",
  line: "hsl(240 6% 84%)",
  ink: "#1B3A36",
};
const FONT = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
export const FADE = 12;

type Shot = { src: string; hold: number };
type Zoom = { scale: number; x: number; y: number }; // x, y: focus point in the screenshot, 0..1
export type SceneSpec =
  | { id: string; kind: "title"; seconds: number }
  | { id: string; kind: "end"; seconds: number }
  | { id: string; kind: "app"; seconds: number; caption: string; shots: Shot[]; from: Zoom; to: Zoom; cut?: boolean };

export type ExplainerProps = { captions: boolean; scenes: SceneSpec[] };

export const totalFrames = (scenes: SceneSpec[], fps: number) =>
  scenes.reduce((n, s) => n + Math.round(s.seconds * fps), 0) - FADE * Math.max(0, scenes.length - 1);

const ease = Easing.bezier(0.33, 0, 0.2, 1);

const Title: React.FC = () => {
  const frame = useCurrentFrame();
  const o = interpolate(frame, [0, 18], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: ease });
  return (
    <AbsoluteFill style={{ background: C.bg, alignItems: "center", justifyContent: "center", fontFamily: FONT, color: C.text }}>
      <div style={{ display: "flex", alignItems: "center", gap: 40, opacity: o, translate: `0px ${interpolate(o, [0, 1], [16, 0])}px` }}>
        <Img src={staticFile("logo.svg")} style={{ width: 168, height: 168 }} />
        <div>
          <div style={{ fontSize: 88, fontWeight: 600, letterSpacing: -1 }}>SystemDesignPartner</div>
          <div style={{ fontSize: 44, color: C.muted, marginTop: 12 }}>Practice system design interviews with an AI interviewer</div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

const End: React.FC = () => {
  const frame = useCurrentFrame();
  const o = interpolate(frame, [0, 18], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: ease });
  return (
    <AbsoluteFill style={{ background: C.bg, alignItems: "center", justifyContent: "center", fontFamily: FONT, color: C.text }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 36, opacity: o }}>
        <Img src={staticFile("logo.svg")} style={{ width: 140, height: 140 }} />
        <div style={{ fontSize: 80, fontWeight: 600, letterSpacing: -1 }}>SystemDesignPartner</div>
        <div style={{ background: C.text, color: "#fff", fontSize: 44, fontWeight: 600, padding: "22px 44px", borderRadius: 12 }}>Download for Mac</div>
        <div style={{ fontSize: 34, color: C.muted }}>Apple silicon and Intel · open source</div>
      </div>
    </AbsoluteFill>
  );
};

const AppScene: React.FC<{ spec: Extract<SceneSpec, { kind: "app" }>; captions: boolean }> = ({ spec, captions }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const durationInFrames = Math.round(spec.seconds * fps);
  // The window: 80% of the screen under a caption, or 90% centred without one.
  const k = captions ? 0.8 : 0.9;
  const w = 1920 * k;
  const h = 1080 * k;
  const left = (1920 - w) / 2;
  const top = captions ? 176 : (1080 - h) / 2;
  const p = interpolate(frame, [0, durationInFrames], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: ease });
  const scale = interpolate(p, [0, 1], [spec.from.scale, spec.to.scale]);
  const fx = interpolate(p, [0, 1], [spec.from.x, spec.to.x]);
  const fy = interpolate(p, [0, 1], [spec.from.y, spec.to.y]);
  // Keep the focus point fixed on screen while zooming, clamped so no edge shows.
  const tx = Math.min(0, Math.max(w - w * scale, w / 2 - fx * w * scale));
  const ty = Math.min(0, Math.max(h - h * scale, h / 2 - fy * h * scale));
  let start = 0;
  const shots = spec.shots.map((s) => {
    const at = start;
    start += s.hold;
    return { ...s, at };
  });
  const captionOpacity = interpolate(frame, [6, 20], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ background: C.bg, fontFamily: FONT, color: C.text }}>
      {captions ? (
        <div style={{ position: "absolute", left, top: 62, fontSize: 60, fontWeight: 600, letterSpacing: -0.5, opacity: captionOpacity }}>
          {spec.caption}
        </div>
      ) : null}
      <div style={{ position: "absolute", left, top, width: w, height: h, overflow: "hidden", borderRadius: 14, border: `2px solid ${C.line}`, background: "#fff" }}>
        <div style={{ position: "absolute", left: 0, top: 0, width: w, height: h, transformOrigin: "0 0", translate: `${tx}px ${ty}px`, scale: String(scale) }}>
          {shots.map((s, i) => {
            const fadeIn = i === 0 || spec.cut ? 1 : interpolate(frame, [s.at, s.at + 4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
            const visible = frame >= s.at - 1 && (i === shots.length - 1 || frame < shots[i + 1].at + (spec.cut ? 0 : 5));
            return visible ? (
              <Img key={s.src} src={staticFile(`frames/${s.src}`)} style={{ position: "absolute", inset: 0, width: w, height: h, opacity: fadeIn }} />
            ) : null;
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const Explainer: React.FC<ExplainerProps> = ({ captions, scenes }) => {
  const { fps } = useVideoConfig();
  return (
    <TransitionSeries>
      {scenes.flatMap((s, i) => {
        const seq = (
          <TransitionSeries.Sequence key={s.id} name={s.id} durationInFrames={Math.round(s.seconds * fps)}>
            {s.kind === "title" ? <Title /> : s.kind === "end" ? <End /> : <AppScene spec={s} captions={captions} />}
          </TransitionSeries.Sequence>
        );
        return i === 0
          ? [seq]
          : [<TransitionSeries.Transition key={`${s.id}-in`} presentation={fade()} timing={linearTiming({ durationInFrames: FADE })} />, seq];
      })}
    </TransitionSeries>
  );
};
