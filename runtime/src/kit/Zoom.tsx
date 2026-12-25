import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "../frame";

export interface ZoomProps {
  /** target point: fractions of the frame (0 to 1) or pixels in the frame (any value above 1) */
  focus: [number, number];
  scale?: number;
  from: number;
  to: number;
  children: React.ReactNode;
}

/** Ease in to `scale` around `focus` between `from` and `to` seconds, then ease back out. */
export const Zoom: React.FC<ZoomProps> = ({ focus, scale = 1.5, from, to, children }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps;
  const ramp = Math.min(0.6, (to - from) / 3);
  const s = interpolate(t, [from, from + ramp, to - ramp, to], [1, scale, scale, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  // Models often pass pixels. A pixel value read as a fraction puts the origin far off screen and the scene goes blank.
  const toPct = (v: number, size: number) => {
    const frac = Math.abs(v) > 1 ? v / size : v;
    return Math.min(1, Math.max(0, Number.isFinite(frac) ? frac : 0.5)) * 100;
  };
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        transform: `scale(${s})`,
        transformOrigin: `${toPct(focus[0], width)}% ${toPct(focus[1], height)}%`,
      }}
    >
      {children}
    </div>
  );
};
