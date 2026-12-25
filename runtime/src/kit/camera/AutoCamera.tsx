import React from "react";
import { useVideoConfig } from "../../frame";
import type { ClipEvent } from "../types";
import { Camera } from "./Camera";
import { planMoves, type CameraStyle, type Move } from "./cameraLogic";

export interface AutoCameraProps {
  /** props.events */
  events?: ClipEvent[];
  /** "calm" (default) pushes in on each click or typing. "dynamic" pushes in harder and spotlights each click. */
  style?: CameraStyle;
  /** Your own moves instead of the planned ones. */
  moves?: Move[];
  children: React.ReactNode;
}

/**
 * Plans the camera from the clip's events: push in on each click or typing, pan across long quiet stretches, one slow push in
 * when the clip has no events. Wrap the whole RecordedClip with it. Pass `moves` only to take over.
 */
export const AutoCamera: React.FC<AutoCameraProps> = ({ events = [], style = "calm", moves, children }) => {
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const planned = moves ?? planMoves(events, style, durationInFrames / fps, { width, height });
  return (
    <Camera moves={planned} events={events}>
      {children}
    </Camera>
  );
};
