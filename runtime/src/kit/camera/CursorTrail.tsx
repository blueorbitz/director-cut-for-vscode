import React from "react";
import { useCurrentFrame, useVideoConfig } from "../../frame";
import type { ClipEvent } from "../types";
import { trailPoints } from "./cameraLogic";

/** A soft tapering line behind the cursor while it glides from one clicked element to the next (from the clip's events). */
export const CursorTrail: React.FC<{ events?: ClipEvent[]; color?: string }> = ({ events = [], color = "#2563eb" }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const pts = trailPoints(frame / fps, events);
  if (pts.length < 2) return null;
  return (
    <svg data-dc-trail width={width} height={height} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {pts.slice(1).map((p, i) => {
        const a = pts[i] as [number, number];
        const k = (i + 1) / (pts.length - 1);
        return <line key={i} x1={a[0]} y1={a[1]} x2={p[0]} y2={p[1]} stroke={color} strokeOpacity={0.55 * k} strokeWidth={4 + 10 * k} strokeLinecap="round" />;
      })}
    </svg>
  );
};
