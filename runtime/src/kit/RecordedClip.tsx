import React from "react";
import { AbsoluteFill, OffthreadVideo } from "remotion";
import { MaskBox } from "./MaskBox";
import type { MaskRegion } from "./types";

/** A Playwright clip with its mask regions drawn over it. Overlays go in children. */
export const RecordedClip: React.FC<{
  src: string;
  maskRegions?: MaskRegion[];
  children?: React.ReactNode;
}> = ({ src, maskRegions = [], children }) => (
  <AbsoluteFill style={{ background: "#000" }}>
    <OffthreadVideo src={src} muted style={{ width: "100%", height: "100%", objectFit: "contain" }} />
    {maskRegions.map((m, i) => (
      <MaskBox key={i} region={m} />
    ))}
    {children}
  </AbsoluteFill>
);