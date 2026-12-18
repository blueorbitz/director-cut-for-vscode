import React from "react";
import { AbsoluteFill } from "remotion";
import { SceneFrame, Zoom, type SceneProps } from "@dc/kit";

// FOCUS is replaced by the test: pixels or fractions of the same point.
export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      <AbsoluteFill style={{ background: "#102030" }}>
        <Zoom focus={FOCUS} scale={1.5} from={0} to={3}>
          <div style={{ position: "absolute", left: 200, top: 150, width: 700, height: 300, background: "linear-gradient(90deg,#f43f5e,#22c55e)", color: "white", fontSize: 60 }}>Stage content</div>
        </Zoom>
      </AbsoluteFill>
    </SceneFrame>
  );
}