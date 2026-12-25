import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { FONT } from "./theme";
import type { Cue } from "./types";

/** The cue showing at time `t` (seconds), or undefined. */
export function activeCue(cues: Cue[], t: number): Cue | undefined {
  return cues.find((c) => t >= c.start && t < c.end);
}

export const Captions: React.FC<{ cues: Cue[] }> = ({ cues }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cue = activeCue(cues, frame / fps);
  if (!cue) return null;
  return (
    <div
      role="status"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 56,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <span
        style={{
          fontFamily: FONT,
          fontSize: 40,
          lineHeight: 1.3,
          color: "#fff",
          background: "rgba(0,0,0,0.72)",
          padding: "10px 24px",
          borderRadius: 10,
          maxWidth: "80%",
          textAlign: "center",
        }}
      >
        {cue.text}
      </span>
    </div>
  );
};