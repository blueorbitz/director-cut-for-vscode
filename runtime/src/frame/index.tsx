// The frame helpers the kit needs: which frame is on screen, the video size, and a few small pieces to place things in time.
// The page draws one frame at a time. DC.mount (./mount.tsx) renders the scene inside FrameProvider with the frame the
// HyperFrames timeline asks for, so the same frame always draws the same pixels. Nothing here reads a clock.
import React from "react";

export interface VideoConfig {
  fps: number;
  width: number;
  height: number;
  durationInFrames: number;
}

interface FrameState extends VideoConfig {
  frame: number;
}

const DEFAULT_STATE: FrameState = { frame: 0, fps: 30, width: 1920, height: 1080, durationInFrames: 1 };

const FrameContext = React.createContext<FrameState>(DEFAULT_STATE);

export const FrameProvider: React.FC<{ frame: number; config: VideoConfig; children?: React.ReactNode }> = ({ frame, config, children }) => (
  <FrameContext.Provider value={{ ...config, frame }}>{children}</FrameContext.Provider>
);

/** The frame on screen, counted from the start of the nearest Sequence (or of the scene). */
export const useCurrentFrame = (): number => React.useContext(FrameContext).frame;

export const useVideoConfig = (): VideoConfig => {
  const { fps, width, height, durationInFrames } = React.useContext(FrameContext);
  return { fps, width, height, durationInFrames };
};

export { interpolate, random } from "./math";
export type { Extrapolate, InterpolateOptions } from "./math";

/** A box that fills its parent. */
export const AbsoluteFill: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ style, ...rest }) => (
  <div {...rest} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, display: "flex", flexDirection: "column", ...style }} />
);

/**
 * Shows its children from frame `from` for `durationInFrames` frames (to the end when not given). Inside, the current frame
 * counts from `from`, so 0 is the first frame shown.
 */
export const Sequence: React.FC<{ from?: number; durationInFrames?: number; children?: React.ReactNode }> = ({ from = 0, durationInFrames = Infinity, children }) => {
  const state = React.useContext(FrameContext);
  const local = state.frame - from;
  if (local < 0 || local >= durationInFrames) return null;
  return <FrameContext.Provider value={{ ...state, frame: local }}>{children}</FrameContext.Provider>;
};
