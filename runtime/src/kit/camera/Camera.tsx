import React from "react";
import { useCurrentFrame, useVideoConfig } from "../../frame";
import type { ClipEvent } from "../types";
import { cameraState, SPOTLIGHT_DIM, type Move } from "./cameraLogic";

export interface CameraProps {
  /** Camera moves, in seconds of the scene. Targets are "click:2", "type:1", "last", a point [x, y] or a box [x, y, w, h] in frame pixels. */
  moves: Move[];
  /** props.events: what happened in the clip. Needed when a move names an event. */
  events?: ClipEvent[];
  children: React.ReactNode;
}

/**
 * Moves the picture: push in, pan, follow the cursor, or dim everything but one box. Wrap the whole RecordedClip with
 * it, so the mask boxes and every overlay move with the clip and stay on the same pixels.
 */
export const Camera: React.FC<CameraProps> = ({ moves, events = [], children }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const st = cameraState(moves, frame / fps, events, { width, height });
  if (st.bad.length > 0) console.warn(`DCWARN bad-event-ref ${[...new Set(st.bad)].join(",")}`);
  const sp = st.spotlight;
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        transform: st.scale === 1 ? undefined : `scale(${st.scale})`,
        transformOrigin: `${st.origin[0]}px ${st.origin[1]}px`,
      }}
    >
      {children}
      {sp ? (
        <div
          data-dc-spotlight
          style={{
            position: "absolute",
            left: sp.box[0],
            top: sp.box[1],
            width: sp.box[2],
            height: sp.box[3],
            borderRadius: 14,
            boxShadow: `0 0 0 4000px rgba(0,0,0,${(SPOTLIGHT_DIM * sp.amount).toFixed(3)})`,
            pointerEvents: "none",
          }}
        />
      ) : null}
    </div>
  );
};
