import React from "react";
import { AbsoluteFill, useVideoConfig } from "../frame";
import { MaskBox } from "./MaskBox";
import type { MaskRegion } from "./types";

/** The clip <video> the scene page holds (lib/stage.mjs writes it), or null. */
const pageClip = (): HTMLVideoElement | null => (typeof document === "undefined" ? null : (document.getElementById("dc-clip") as HTMLVideoElement | null));

/**
 * A Playwright clip with its mask regions drawn over it. Overlays go in children.
 * The video is a timed HyperFrames clip: HyperFrames seeks it to the frame on screen, so it plays in step with the scene
 * even inside a Zoom or Camera. The scene page already holds it (#dc-clip, so every HyperFrames tool sees it); this part
 * moves that element into its box. A page without one (a test) gets its own <video> from `src`.
 */
export const RecordedClip: React.FC<{
  src: string;
  maskRegions?: MaskRegion[];
  children?: React.ReactNode;
}> = ({ src, maskRegions = [], children }) => {
  const { fps, durationInFrames } = useVideoConfig();
  const holder = React.useRef<HTMLDivElement>(null);
  const existing = pageClip();
  React.useLayoutEffect(() => {
    const video = pageClip();
    if (video && holder.current && video.parentElement !== holder.current) holder.current.appendChild(video);
  }, []);
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      {existing ? (
        <div ref={holder} style={{ position: "absolute", left: 0, top: 0, width: "100%", height: "100%" }} />
      ) : (
        <video
          className="clip"
          src={src}
          muted
          playsInline
          data-start="0"
          data-duration={String(durationInFrames / fps)}
          data-track-index="0"
          style={{ width: "100%", height: "100%", objectFit: "contain" }}
        />
      )}
      {maskRegions.map((m, i) => (
        <MaskBox key={i} region={m} />
      ))}
      {children}
    </AbsoluteFill>
  );
};
