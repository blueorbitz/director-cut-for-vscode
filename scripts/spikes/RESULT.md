# Spike results (scene-polish)

Run on 2026-12-19, Windows, Remotion 4.0.548, Playwright 1.66.0 with `chromium_headless_shell-1259` installed in `remotion/.browsers` (git-ignored).

## S1: clip time and viewport (`clip-events.mjs`)

A page turns red at a click. `remotion/capture.mjs` recorded it at 640x360, and ffmpeg read the clip frame by frame.

| Measure | Value |
|---|---|
| Click `t` in `events.json` | 3.015 s |
| First red frame in the clip (25 fps) | 2.96 s |
| Offset | -0.055 s (about 1 frame) |
| Clip size vs `viewport` | 640x360 and 640x360, equal |

Result: yes. Event time equals clip time within one frame, so scene time = clip time. The clip has the same pixel size as `viewport`, so the contain mapping of D7.1 reduces to scaling by `min(W/vw, H/vh)`. No `clipOffset` is needed. The box position was not checked pixel by pixel; the equal size makes the mapping direct, and T2.1 tests the arithmetic.

## S2: hover from the cursor

`FauxCursor` takes a path of `{ t, x, y }` keys and does not read the DOM. Hover therefore needs no DOM measure: a pure helper `useHover(path, rect)` can test whether the cursor position at the current frame is inside a rect and return an eased 0 to 1.

Result: yes, with a rect given by the scene (TSX path) or by the layout formulas (spec path). Automatic hover through `data-dc-id` is not needed. T3.2 builds `useHover`.

## S3: cost of frames (`frames-cost.mjs`)

One bundle, then stills on the `good` fixture (90 frames, 1920x1080).

| Step | Seconds |
|---|---|
| Bundle | 9.6 |
| Select composition | 24.9 (first run; includes the browser download) |
| 1 still | 0.32 |
| 4 stills | 1.32 |
| 6 stills | 1.92 |

Result: stills cost about 0.3 s each once the bundle exists. The faux check keeps 6 frames. A heavier scene will cost more per still, but the 25 s limit in T0.3 is far away.
