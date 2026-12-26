import React from "react";
import { LookContext, type Look } from "../stageshow/kit/looks";
import "../stageshow/kit/stage.css";

export interface StageSurfaceProps {
  /** accent color for Stageshow parts, usually props.brand.color */
  accent?: string;
  theme?: Look["theme"];
  palette?: Look["palette"];
  fidelity?: Look["fidelity"];
  width: number | string;
  height: number | string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Gives Stageshow parts (Window, Row, Button, ...) the design tokens they need.
 * Parts rendered outside it have no colors. It is static: no script, no timers.
 * Put motion in your own components with useCurrentFrame().
 */
export const StageSurface: React.FC<StageSurfaceProps> = ({
  accent,
  theme = "light",
  palette = "accent",
  fidelity = "standard",
  width,
  height,
  style,
  children,
}) => (
  <LookContext.Provider value={{ theme, palette, fidelity, layout: "wide" }}>
    <div
      className="ss-stage"
      data-theme={theme}
      data-palette={palette}
      data-fidelity={fidelity}
      data-layout="wide"
      style={{ width, height, position: "relative", overflow: "hidden", background: "var(--ss-canvas)", ...(accent ? ({ "--ss-accent": accent } as React.CSSProperties) : {}), ...style }}
    >
      {children}
    </div>
  </LookContext.Provider>
);