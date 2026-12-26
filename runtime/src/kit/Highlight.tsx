import React from "react";
import { useCurrentFrame, useVideoConfig } from "../frame";
import { HIGHLIGHT } from "./theme";
import { windowOpacity } from "./Callout";

export interface HighlightProps {
  /** x, y, width, height in pixels of the video frame */
  box: [number, number, number, number];
  from: number;
  to: number;
  color?: string;
}

export const Highlight: React.FC<HighlightProps> = ({ box, from, to, color = HIGHLIGHT }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const opacity = windowOpacity(frame / fps, from, to);
  if (opacity <= 0) return null;
  const [x, y, w, h] = box;
  return (
    <div
      style={{
        position: "absolute",
        left: x - 6,
        top: y - 6,
        width: w + 12,
        height: h + 12,
        border: `5px solid ${color}`,
        borderRadius: 10,
        boxShadow: `0 0 0 9999px rgba(0,0,0,${0.35 * opacity})`,
        opacity,
        pointerEvents: "none",
      }}
    />
  );
};