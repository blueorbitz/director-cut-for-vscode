import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { FONT, onColor } from "./theme";
import { windowOpacity } from "./Callout";

export const StepBadge: React.FC<{
  n: number;
  x: number;
  y: number;
  from: number;
  to: number;
  color?: string;
}> = ({ n, x, y, from, to, color = "#2563eb" }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const opacity = windowOpacity(frame / fps, from, to);
  if (opacity <= 0) return null;
  return (
    <div
      aria-label={`Step ${n}`}
      style={{
        position: "absolute",
        left: x,
        top: y,
        width: 56,
        height: 56,
        borderRadius: 28,
        background: color,
        color: onColor(color),
        fontFamily: FONT,
        fontWeight: 700,
        fontSize: 32,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        opacity,
      }}
    >
      {n}
    </div>
  );
};