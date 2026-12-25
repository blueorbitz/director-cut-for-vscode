import React from "react";
import { AbsoluteFill } from "../frame";
import { Captions } from "./Captions";
import { FONT } from "./theme";
import type { SceneProps } from "./types";

/**
 * Wraps every scene: captions and the font. The voice-over is a timed <audio> clip that the scene page template places
 * outside the kit, so HyperFrames mixes it.
 */
export const SceneFrame: React.FC<{ scene: SceneProps; children: React.ReactNode; captions?: boolean }> = ({
  scene,
  children,
  captions = true,
}) => (
  <AbsoluteFill style={{ fontFamily: FONT }}>
    {children}
    {captions ? <Captions cues={scene.cues} /> : null}
  </AbsoluteFill>
);
