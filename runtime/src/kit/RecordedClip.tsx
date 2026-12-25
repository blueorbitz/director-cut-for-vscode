import React from "react";
import { AbsoluteFill, useVideoConfig } from "../frame";
import { MaskBox } from "./MaskBox";
import type { MaskRegion } from "./types";

/**
 * A Playwright clip with its mask regions drawn over it. Overlays go in children.
 * The video is a timed HyperFrames clip: HyperFrames seeks it to the frame on screen, so it plays in step with the scene
 * even inside a Zoom or Camera. React keeps the element in place between frames.
 */
export const RecordedClip: React.FC<{
  src: string;
  maskRegions?: MaskRegion[];
  children?: React.ReactNode;
}> = ({ src, maskRegions = [], children }) => {
  const { fps, durationInFrames } = useVideoConfig();
  return (
    <AbsoluteFill style={{ background: "#000" }}>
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
      {maskRegions.map((m, i) => (
        <MaskBox key={i} region={m} />
      ))}
      {children}
    </AbsoluteFill>
  );
};
