import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";

export interface ZoomProps {
  /** target point as fractions of the frame (0 to 1) */
  focus: [number, number];
  scale?: number;
  from: number;
  to: number;
  children: React.ReactNode;
}

/** Ease in to `scale` around `focus` between `from` and `to` seconds, then ease back out. */
export const Zoom: React.FC<ZoomProps> = ({ focus, scale = 1.5, from, to, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const ramp = Math.min(0.6, (to - from) / 3);
  const s = interpolate(t, [from, from + ramp, to - ramp, to], [1, scale, scale, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        transform: `scale(${s})`,
        transformOrigin: `${focus[0] * 100}% ${focus[1] * 100}%`,
      }}
    >
      {children}
    </div>
  );
};