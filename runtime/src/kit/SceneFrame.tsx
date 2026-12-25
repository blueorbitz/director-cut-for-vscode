import React from "react";
import { AbsoluteFill, Audio, Sequence } from "remotion";
import { Captions } from "./Captions";
import { Probe } from "./Probe";
import { FONT } from "./theme";
import type { SceneProps } from "./types";

/** Wraps every scene: voice audio, captions, and the font. */
export const SceneFrame: React.FC<{ scene: SceneProps; children: React.ReactNode; captions?: boolean }> = ({
  scene,
  children,
  captions = true,
}) => (
  <AbsoluteFill style={{ fontFamily: FONT }}>
    {children}
    {scene.audio ? (
      <Sequence from={0}>
        <Audio src={scene.audio} />
      </Sequence>
    ) : null}
    {captions ? <Captions cues={scene.cues} /> : null}
    {scene.probe ? <Probe /> : null}
  </AbsoluteFill>
);