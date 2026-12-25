import type { Cue, SceneProps } from "./kit/types";

export interface FinalScene {
  id: string;
  props: SceneProps;
}

/** Narration windows in seconds from the start of the final video. */
export function narrationWindows(scenes: FinalScene[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let offset = 0;
  for (const s of scenes) {
    for (const c of s.props.cues as Cue[]) out.push([offset + c.start, offset + c.end]);
    offset += s.props.durationInFrames / s.props.fps;
  }
  return out;
}

/** Music volume at time t: ducked under narration, with a short ramp either side. */
export function musicVolumeAt(t: number, windows: Array<[number, number]>, base = 0.25, ducked = 0.08, ramp = 0.3): number {
  let closest = Infinity;
  for (const [a, b] of windows) {
    const d = t < a ? a - t : t > b ? t - b : 0;
    if (d < closest) closest = d;
  }
  if (closest >= ramp) return base;
  return ducked + (base - ducked) * (closest / ramp);
}
