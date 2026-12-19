import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { FONT, onColor } from "./theme";
import { windowOpacity } from "./Callout";
import { badgePlacement, type EventRef } from "./camera/cameraLogic";
import type { ClipEvent } from "./types";

interface BadgeBase {
  n: number;
  color?: string;
}

/** A badge at a pixel position of the frame, shown from `from` to `to` seconds. */
export interface StepBadgeAtPoint extends BadgeBase {
  x: number;
  y: number;
  from: number;
  to: number;
}

/**
 * A badge on a clip event: `at="click:2"` puts it on the corner of the second click's box, from 0.2 s before the click
 * until `hold` seconds after it (at least 1.5 s). `events` is props.events.
 */
export interface StepBadgeAtEvent extends BadgeBase {
  at: EventRef;
  events?: ClipEvent[];
  hold?: number;
}

export type StepBadgeProps = StepBadgeAtPoint | StepBadgeAtEvent;

export const StepBadge: React.FC<StepBadgeProps> = (props) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const { n, color = "#2563eb" } = props;
  let place: { x: number; y: number; from: number; to: number } | null;
  if ("at" in props) {
    place = badgePlacement(props.at, props.events ?? [], { width, height }, props.hold);
    if (!place) console.warn(`DCWARN bad-event-ref ${props.at}`);
  } else {
    place = { x: props.x, y: props.y, from: props.from, to: props.to };
  }
  if (!place) return null;
  const opacity = windowOpacity(frame / fps, place.from, place.to);
  if (opacity <= 0) return null;
  return (
    <div
      aria-label={`Step ${n}`}
      style={{
        position: "absolute",
        left: place.x,
        top: place.y,
        width: 56,
        height: 56,
        borderRadius: 28,
        background: color,
        color: onColor(color),
        fontFamily: FONT,
        fontWeight: 700,
        fontSize: 32,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        opacity,
      }}
    >
      {n}
    </div>
  );
};
