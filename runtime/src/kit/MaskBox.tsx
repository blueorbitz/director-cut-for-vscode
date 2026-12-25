import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import type { MaskRegion } from "./types";

/** Selectors that are always masked in a recorded clip (R4.8). */
export const ALWAYS_MASK_SELECTORS = [
  "input[type=password]",
  "[data-secret]",
  "input[name*=token i]",
  "input[name*=api_key i]",
];

export function maskVisible(m: MaskRegion, t: number): boolean {
  return t >= (m.start ?? 0) && (m.end === undefined || t <= m.end);
}

export const MaskBox: React.FC<{ region: MaskRegion }> = ({ region }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!maskVisible(region, frame / fps)) return null;
  const [x, y, w, h] = region.box;
  const base: React.CSSProperties = {
    position: "absolute",
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${w * 100}%`,
    height: `${h * 100}%`,
    borderRadius: 6,
  };
  return region.style === "box" ? (
    <div data-mask="box" style={{ ...base, background: "#000" }} />
  ) : (
    <div
      data-mask="blur"
      style={{ ...base, backdropFilter: "blur(18px)", WebkitBackdropFilter: "blur(18px)", background: "rgba(0,0,0,0.25)" }}
    />
  );
};