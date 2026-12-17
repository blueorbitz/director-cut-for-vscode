import React from "react";
import { Card, SceneFrame, type SceneProps } from "@dc/kit";

export default function Scene(props: SceneProps) {
  const n: number = "not a number";
  return <SceneFrame scene={props}><Card title={n} brand={props.brand} /></SceneFrame>;
}