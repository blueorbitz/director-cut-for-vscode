import React from "react";
import { AutoCamera, Callout, ClickRipple, RecordedClip, SceneFrame, StepBadge, type SceneProps } from "@dc/kit";

// A recorded scene: the clip, the camera planned from the clip's events, and one to three short overlays.
// props.events lists what happened in the clip (clicks, typing) with times in seconds and boxes in frame pixels.
export default function Scene(props: SceneProps) {
  const events = props.events ?? [];
  const firstClick = events.find((e) => e.action === "click" && e.box);
  const typing = events.find((e) => e.action === "type" && e.box);
  // Keep the callout off the thing it points at. On a wide box (a table row) it goes inside the right end, where rows are
  // usually empty. On a small box (a button) it goes above it. With no click it sits in the top left.
  const callout = (() => {
    const b = firstClick?.box;
    if (!firstClick || !b) return { x: 160, y: 120, from: 0.5, to: 3 };
    const wide = b[2] > 900;
    const x = wide ? b[0] + b[2] - 440 : Math.min(1480, b[0]);
    const y = wide ? b[1] + (b[3] - 60) / 2 : Math.max(40, b[1] - 90);
    return { x, y, from: firstClick.t - 0.3, to: firstClick.t + 2.2 };
  })();

  return (
    <SceneFrame scene={props}>
      {/* AutoCamera wraps the whole clip, so the mask boxes and the overlays move with the picture. */}
      <AutoCamera events={events} style="calm">
        <RecordedClip src={props.clip!} maskRegions={props.maskRegions}>
          <ClickRipple events={events} color={props.brand.color} />
          <StepBadge n={1} at="click:1" events={events} color={props.brand.color} />
          <Callout text="Pick the project" x={callout.x} y={callout.y} from={callout.from} to={callout.to} color={props.brand.color} />
          {typing ? <StepBadge n={2} at="type:1" events={events} color={props.brand.color} /> : null}
        </RecordedClip>
      </AutoCamera>
    </SceneFrame>
  );
}
