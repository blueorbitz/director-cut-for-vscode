import React from "react";
import { AbsoluteFill } from "remotion";
import { Card, SceneFrame, Callout, FauxCursor, type SceneProps } from "@dc/kit";

export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      <Card title={props.title} subtitle="Sample" brand={props.brand} />
      <AbsoluteFill>
        <Callout text="Hello" x={200} y={200} from={0.2} to={2} />
        <FauxCursor path={[{ t: 0, x: 100, y: 100 }, { t: 1, x: 400, y: 300, click: true }]} />
      </AbsoluteFill>
    </SceneFrame>
  );
}