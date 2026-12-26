import React from "react";
import { useCurrentFrame, useVideoConfig } from "../../frame";
import { StageSurface } from "../StageSurface";
import { FONT } from "../theme";
import type { Brand } from "../types";
import { cardMotion, type CardMotion } from "./cardLogic";

/** Enter, hold and leave for a card, from the current frame. Layouts apply it to their content block. */
export function useCardMotion(): CardMotion {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  return cardMotion(frame, fps, durationInFrames);
}

export interface CardStageProps {
  brand: Brand;
  look?: "light" | "dark";
  children: React.ReactNode;
}

/**
 * The surface every card sits on: a Stageshow StageSurface at frame size, the brand color as accent, a soft accent
 * wash and a faint 8 px grid. Put one layout (TitleCard, StatCard, ListCard, QuoteCard) inside it.
 */
export const CardStage: React.FC<CardStageProps> = ({ brand, look = "light", children }) => {
  const { width, height } = useVideoConfig();
  const dark = look === "dark";
  const line = dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.035)";
  return (
    <StageSurface accent={brand.color} theme={look} width={width} height={height} style={{ fontFamily: FONT, background: "var(--ss-canvas)" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: `radial-gradient(90% 80% at 15% 0%, color-mix(in srgb, ${brand.color} 14%, transparent), transparent 70%)`,
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage: `linear-gradient(${line} 1px, transparent 1px), linear-gradient(90deg, ${line} 1px, transparent 1px)`,
          backgroundSize: "64px 64px",
        }}
      />
      <div style={{ position: "absolute", inset: 96, display: "flex", alignItems: "center", justifyContent: "center" }}>{children}</div>
    </StageSurface>
  );
};
