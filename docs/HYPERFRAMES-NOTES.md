# HyperFrames in Director's Cut: notes

Director's Cut renders scenes with [HyperFrames](https://github.com/heygen-com/hyperframes) 0.10.70 (Apache 2.0). It
used Remotion 4.0.548 before. This file lists what changed for a scene and what looks or works differently.

## Look your own: sample stills

`cd runtime && npm run sample-stills` (FFmpeg on `PATH`, or `DC_FFMPEG_DIR` set) writes one still of each scene kind to
`runtime/test/out/stills/`: `card.png`, `faux-table.png`, `faux-dashboard.png`, `record.png`, `camera-move.png`. No
model is called.

## What is the same

- The kit and Stageshow are the same React code, drawn frame by frame from the frame number (`src/frame`). The pixel
  tests of the camera, mask, ripple, badge, trail, cards and live helpers pass unchanged in their numbers (mask area at
  scale 1.4, red area of a push in, toast and skeleton regions).
- Layout probe (text boxes, font sizes in frame pixels, marks, window, cursor) gives the same numbers on the faux-table
  example as before (window 1651 px wide, 24.5 px text).
- Voice-over, captions and ducked music.

## What is different

| Area | Before (Remotion) | Now (HyperFrames) |
|---|---|---|
| Scene files | `Scene.tsx` (React, type-checked) | `scene.html` plus optional `scene.js` (plain script, `DC.html` tagged templates) |
| Check | `tsc` type errors with lines | HyperFrames lint findings with lines in `scene.html`; no type check |
| A list card with 2 or 6 items | type error | caught by the extension's scene lint (`sceneLint.ts`) |
| CSS transitions | ran on the browser clock | turned off on the stage (they cannot be seeked); a transition in a scene is a lint warning |
| Stills | `renderStill` | `hyperframes snapshot` |
| Preview time | one bundle reused | about 7 to 9 s for a 3 s scene on this machine (browser start and calibration each time) |
| Audio codec | MP3 | MP3 (re-encoded after the HyperFrames render, which writes AAC) |
| Final cut | one composition | each scene rendered alone, joined with a stream copy; changed scenes only when a cache path is given |
| Browsers | Remotion's Chrome plus Playwright Chromium | HyperFrames' chrome-headless-shell plus Playwright Chromium |
| Needs | Node 18 | Node 22.19 or newer, FFmpeg and FFprobe |

## Known limits

- `hyperframes snapshot` sees only media that is in the page when it loads, so the clip `<video>` is written into the
  page by the runtime and moved into the kit's box by `RecordedClip`. A model must not write its own `<video>`.
- The Stageshow skill's reference pages still describe parts by their React props. In a scene those props are the
  attributes of the `ss-*` tags (or the props passed with `DC.html`).

## Checked on this machine (2026-12-25, Windows, Node 22.23.5, FFmpeg 6.1.1 from a folder on PATH)

| Check | Result |
|---|---|
| Unit tests (`npm test`) | 1134 pass |
| Runtime tests (`cd runtime && npm test`) | 51 pass, 1 skip (a SIGTERM test that Windows cannot run, older than this change) |
| VS Code integration (`npm run test:int`) | 37 pass |
| Real runtime install and render (`test/unit/infraReal.test.ts`) | pass: `npm ci`, HyperFrames Chrome, check, still, preview, final cut, a recorded clip with voice |
| End to end in VS Code (`node test/e2e/run.mjs`, scripted model) | pass: brief to `final.mp4` (4 scenes, one recorded; 976 KB) |
| Packaged VSIX (`npm run test:vsix`) | pass |
| Playwright webview suite (`npm run test:webview`) | 91 pass, 7 fail; the same 7 fail on `d83ecc8`, before this change |

Timings: a 3 s preview takes 7 to 9 s; a cold first render about 15 s. A still (`hyperframes snapshot`) takes 1 to 5 s.

## Not done, or for you to check

- Look at the sample stills (`npm run sample-stills`) and judge the look by eye.
- Build one real scene with a real model: the prompts and skills are rewritten for HTML scenes, but no model has written one yet.
- The Stageshow reference pages (`skills/stageshow/references`, `teaching`) still describe parts in React terms; the skill's first section says how they map to `ss-*` tags and `DC.html`.
- Old design docs (`docs/PLAN.md`, `docs/REVIEW.md`, `docs/HANDOVER-scene-quality-spec.md`, `docs/mockups`) are kept as history and still name Remotion.
- FFmpeg is not installed system wide on this machine; the tests used a copy on `PATH`. Install it (`winget install Gyan.FFmpeg`) before using the extension.
