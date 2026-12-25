import React from "react";
import { useCurrentFrame, useVideoConfig } from "../../frame";
import type { ClipEvent } from "../types";
import { ripple } from "./cameraLogic";

/** A ring at the center of every click event of the clip, growing and fading over half a second. */
export const ClickRipple: React.FC<{ events?: ClipEvent[]; color?: string }> = ({ events = [], color = "#2563eb" }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  return (
    <>
      {events
        .filter((e) => e.action === "click" && e.center)
        .map((e, i) => {
          const r = ripple(t, e.t);
          if (!r || !e.center) return null;
          return (
            <div
              key={i}
              data-dc-ripple
              style={{
                position: "absolute",
                left: e.center[0] - r.radius,
                top: e.center[1] - r.radius,
                width: r.radius * 2,
                height: r.radius * 2,
                borderRadius: "50%",
                border: `6px solid ${color}`,
                opacity: r.opacity,
                pointerEvents: "none",
              }}
            />
          );
        })}
    </>
  );
};
