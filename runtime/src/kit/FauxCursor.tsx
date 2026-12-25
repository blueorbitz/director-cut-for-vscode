import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";

export interface CursorKey {
  /** seconds */
  t: number;
  x: number;
  y: number;
  click?: boolean;
}

/** A frame-driven cursor. Stageshow's own cursor runs on timers, which a frame-by-frame render cannot repeat. */
export const FauxCursor: React.FC<{ path: CursorKey[]; color?: string }> = ({ path, color = "#111" }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (path.length === 0) return null;
  const t = frame / fps;
  const ts = path.map((p) => p.t);
  const x = interpolate(t, ts, path.map((p) => p.x), { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const y = interpolate(t, ts, path.map((p) => p.y), { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const clicking = path.some((p) => p.click && t >= p.t && t < p.t + 0.25);
  return (
    <svg
      data-dc-cursor
      data-dc-click={clicking ? "true" : "false"}
      width={36}
      height={36}
      viewBox="0 0 24 24"
      style={{ position: "absolute", left: x, top: y, transform: `scale(${clicking ? 0.85 : 1})`, filter: "drop-shadow(0 2px 3px rgba(0,0,0,.35))" }}
    >
      <path d="M4 2l14 8-6 2 4 8-3 1-4-8-5 4z" fill={color} stroke="#fff" strokeWidth={1.2} />
    </svg>
  );
};