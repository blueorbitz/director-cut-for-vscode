import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { FONT, onColor } from "./theme";

export interface CalloutProps {
  text: string;
  /** position in pixels of the video frame */
  x: number;
  y: number;
  /** seconds */
  from: number;
  to: number;
  color?: string;
}

/** Visible-window helper: 0 to 1 fade in and out around [from, to] seconds. */
export function windowOpacity(t: number, from: number, to: number, fade = 0.2): number {
  if (t < from || t > to) return 0;
  return Math.min(interpolate(t, [from, from + fade], [0, 1], { extrapolateRight: "clamp" }),
    interpolate(t, [to - fade, to], [1, 0], { extrapolateLeft: "clamp" }));
}

export const Callout: React.FC<CalloutProps> = ({ text, x, y, from, to, color = "#2563eb" }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const opacity = windowOpacity(frame / fps, from, to);
  if (opacity <= 0) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        opacity,
        background: color,
        color: onColor(color),
        fontFamily: FONT,
        fontSize: 32,
        padding: "10px 18px",
        borderRadius: 10,
        boxShadow: "0 8px 24px rgba(0,0,0,0.25)",
        maxWidth: 520,
      }}
    >
      {text}
    </div>
  );
};