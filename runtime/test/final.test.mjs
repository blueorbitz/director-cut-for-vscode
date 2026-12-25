import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { musicVolumeAt, narrationWindows } from "../src/ducking.ts";
import { buildEntry } from "../render.mjs";

const scene = (frames, cues) => ({ id: "x", props: { fps: 30, durationInFrames: frames, cues } });

test("narration windows are offset by earlier scenes", () => {
  const w = narrationWindows([scene(60, [{ start: 0.5, end: 1.5, text: "a" }]), scene(90, [{ start: 0, end: 1, text: "b" }])]);
  assert.deepEqual(w, [[0.5, 1.5], [2, 3]]);
});

test("music ducks under narration and recovers", () => {
  const w = [[2, 4]];
  assert.equal(musicVolumeAt(3, w, 0.25, 0.08), 0.08);
  assert.equal(musicVolumeAt(10, w, 0.25, 0.08), 0.25);
  const mid = musicVolumeAt(4.15, w, 0.25, 0.08);
  assert.ok(mid > 0.08 && mid < 0.25);
});

test("no narration means full music volume", () => {
  assert.equal(musicVolumeAt(1, [], 0.25, 0.08), 0.25);
});

test("buildEntry stages assets and sums frames", () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "dc-entry-"));
  const pub = path.join(work, "public");
  fs.mkdirSync(pub);
  const voice = path.join(work, "v.wav");
  fs.writeFileSync(voice, "RIFF");
  const manifest = {
    output: "o.mp4", fps: 30, width: 1920, height: 1080,
    scenes: [
      { id: "a", file: path.join(work, "A.tsx"), props: { durationInFrames: 30, cues: [], audio: "" }, assets: { audio: voice } },
      { id: "b", file: path.join(work, "B.tsx"), props: { durationInFrames: 45, cues: [], audio: "" } },
    ],
  };
  const { source, total } = buildEntry(manifest, pub);
  assert.equal(total, 75);
  assert.match(source, /__static\/0-voice\.wav/);
  assert.ok(fs.existsSync(path.join(pub, "0-voice.wav")));
  assert.match(source, /durationInFrames: 75/);
});