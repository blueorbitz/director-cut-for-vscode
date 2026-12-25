export interface Cue {
  /** seconds from the start of the scene */
  start: number;
  end: number;
  text: string;
}

/** One thing that happened in a recorded clip. `t` is seconds from the start of the clip, which is the start of the scene. */
export interface ClipEvent {
  t: number;
  action: "click" | "type" | "scroll" | "goto";
  /** x, y, width, height in frame pixels. Missing for a goto. */
  box?: [number, number, number, number];
  /** center of the box in frame pixels */
  center?: [number, number];
  /** the selector the capture used, only for a label */
  selector?: string;
  /** number of characters typed, never the text */
  chars?: number;
}

export interface Brand {
  name: string;
  color: string;
  logo?: string;
}

export interface MaskRegion {
  /** x, y, width, height as fractions of the frame (0 to 1) */
  box: [number, number, number, number];
  style: "blur" | "box";
  /** seconds; omitted means the whole scene */
  start?: number;
  end?: number;
}

/** Props every scene receives. Written to props.json by the scene builder. */
export interface SceneProps {
  id: string;
  title: string;
  brand: Brand;
  fps: number;
  width: number;
  height: number;
  /** Length of the voice audio in seconds. 0 when the scene is silent. */
  audioSeconds: number;
  /** Seconds added after the audio ends. */
  padding: number;
  /** Total frames. Always durationFromAudio(...) unless the scene is silent. */
  durationInFrames: number;
  /** URL of the voice file. Empty for a silent scene. */
  audio: string;
  cues: Cue[];
  /** record scenes: URL of the clip and the regions to hide in it */
  clip?: string;
  maskRegions?: MaskRegion[];
  /** record scenes: what happened in the clip, in frame pixels. Written from events.json (src/core/clipEvents.ts has the same shape). */
  events?: ClipEvent[];
  /** Set only by the layout checks: the scene logs where its text is (see Probe). */
  probe?: boolean;
  /** Anything else the scene needs (sample data, step labels, ...). */
  data?: Record<string, unknown>;
}

export const DEFAULT_PADDING = 0.6;
export const DEFAULT_SILENT_SECONDS = 4;

/** Scene length in frames: the audio plus padding (R4.6). */
export function durationFromAudio(
  audioSeconds: number,
  fps: number,
  padding: number = DEFAULT_PADDING,
  plannedSeconds: number = DEFAULT_SILENT_SECONDS,
): number {
  const seconds = audioSeconds > 0 ? audioSeconds + padding : plannedSeconds;
  return Math.max(1, Math.ceil(seconds * fps));
}