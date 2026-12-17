import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { FONT, onColor } from "./theme";
import type { Brand } from "./types";

export interface CardProps {
  title: string;
  subtitle?: string;
  brand: Brand;
}

/** Title, intro, outro or text slide. */
export const Card: React.FC<CardProps> = ({ title, subtitle, brand }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = Math.min(1, frame / (fps * 0.5));
  const opacity = interpolate(t, [0, 1], [0, 1]);
  const rise = interpolate(t, [0, 1], [24, 0]);
  const fg = onColor(brand.color);
  return (
    <AbsoluteFill
      style={{
        background: brand.color,
        color: fg,
        fontFamily: FONT,
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        padding: 96,
      }}
    >
      <div style={{ opacity, transform: `translateY(${rise}px)`, maxWidth: 1400 }}>
        {brand.logo ? (
          <img src={brand.logo} alt="" style={{ height: 96, marginBottom: 32 }} />
        ) : null}
        {brand.name ? (
          <div style={{ fontSize: 28, letterSpacing: 4, textTransform: "uppercase", opacity: 0.8, marginBottom: 24 }}>
            {brand.name}
          </div>
        ) : null}
        <div style={{ fontSize: 88, fontWeight: 700, lineHeight: 1.1 }}>{title}</div>
        {subtitle ? <div style={{ fontSize: 40, marginTop: 28, opacity: 0.9 }}>{subtitle}</div> : null}
      </div>
    </AbsoluteFill>
  );
};