import React from "react";
import { AutoCamera, Callout, ClickRipple, RecordedClip, SceneFrame, StepBadge, type SceneProps } from "@dc/kit";

// A recorded scene: the clip, the camera planned from the clip's events, and one to three short overlays.
// props.events lists what happened in the clip (clicks, typing) with times in seconds and boxes in frame pixels.
export default function Scene(props: SceneProps) {
  const events = props.events ?? [];
  const firstClick = events.find((e) => e.action === "click" && e.box);
  const typing = events.find((e) => e.action === "type" && e.box);
  // Put the callout just above the first click, or in the top left when the clip has no click.
  const callout = firstClick?.box ? { x: firstClick.box[0], y: Math.max(40, firstClick.box[1] - 90), from: firstClick.t - 0.3, to: firstClick.t + 2.2 } : { x: 160, y: 120, from: 0.5, to: 3 };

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
