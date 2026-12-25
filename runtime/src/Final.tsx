import React from "react";
import { Audio, Series, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { SceneProps } from "./kit/types";
import { musicVolumeAt, narrationWindows } from "./ducking";
export { musicVolumeAt, narrationWindows } from "./ducking";

export interface MusicSpec {
  /** "__static/<name>" (rendered file) or a URL */
  src: string;
  /** volume when nobody is talking */
  volume?: number;
  /** volume under narration */
  duckedVolume?: number;
}

import type { FinalScene } from "./ducking";
export type { FinalScene } from "./ducking";

export const STATIC_PREFIX = "__static/";

/** Turn "__static/x.wav" into a staticFile URL; leave real URLs alone. */
export function resolveAsset(src: string): string {
  if (!src) return src;
  return src.startsWith(STATIC_PREFIX) ? staticFile(src.slice(STATIC_PREFIX.length)) : src;
}

const SceneHost: React.FC<{ Component: React.ComponentType<SceneProps>; props: SceneProps }> = ({ Component, props }) => {
  const resolved: SceneProps = { ...props, audio: resolveAsset(props.audio), clip: props.clip ? resolveAsset(props.clip) : props.clip };
  return <Component {...resolved} />;
};

export interface FinalProps {
  scenes: FinalScene[];
  components: Array<React.ComponentType<SceneProps>>;
  music?: MusicSpec;
}

/** Root composition of the final cut: accepted scenes in order, music ducked under narration. */
export const Final: React.FC<FinalProps> = ({ scenes, components, music }) => {
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const windows = React.useMemo(() => narrationWindows(scenes), [scenes]);
  return (
    <>
      <Series>
        {scenes.map((s, i) => (
          <Series.Sequence key={s.id} durationInFrames={s.props.durationInFrames}>
            <SceneHost Component={components[i]} props={s.props} />
          </Series.Sequence>
        ))}
      </Series>
      {music ? (
        <Audio
          src={resolveAsset(music.src)}
          loop
          volume={() => musicVolumeAt(frame / fps, windows, music.volume ?? 0.25, music.duckedVolume ?? 0.08)}
        />
      ) : null}
    </>
  );
};