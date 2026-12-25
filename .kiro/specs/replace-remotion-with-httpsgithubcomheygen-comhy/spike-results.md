# HyperFrames spike results (2026-12-25)

Versions (exact): hyperframes 0.10.70, @hyperframes/producer 0.10.70, @hyperframes/lint 0.10.70, gsap 3.15.1, react/react-dom 19.3.1, esbuild 0.28.2. Node 22.23.5. FFmpeg 6.1.1 (essentials build, run from a scratch PATH folder; not installed system-wide).

Note: this npm blocks install scripts (`allowScripts`). The `ffmpeg-static` and `puppeteer` postinstalls did not run. The Chrome download therefore must come from `hyperframes browser ensure`, which works (chrome-headless-shell 158.0.8127.107).

| Spike | Result | Decision |
|---|---|---|
| 0.1 React redraw in a GSAP proxy tween `onUpdate` with `flushSync` | PASS. 60-frame render. Two renders have identical `framemd5`. Box position per frame is correct. | Keep the proxy tween. No frame adapter. |
| 0.2 Lint | PASS after one change: lint cannot see `window.__timelines` set inside the bundle (`missing_timeline_registry`). | The scene template registers it inline: `window.__timelines["id"] = DC.mount(...)`. `DC.mount` returns the timeline. |
| 0.3 `<video>` inside transformed, clipped React parent | PASS for both `.mp4` and `.webm`. Frames at 0.5 s, 1.5 s, 2.5 s show red, green, blue as in the source. | No webm to mp4 conversion. Playwright clips are used as they are. |
| 0.4 `snapshot --elements` for the layout probe | PARTIAL. Boxes and labels are right, and snapshot seeks correctly (label `f15` at 0.5 s). No font size, color, marks, window, cursor or data-dc-id. | Stills (PNG) come from `snapshot`. The probe comes from the kit's `collectProbe` run in Playwright after seeking the timeline. |
| 0.5 Offline and cost | PASS. Render with a dead proxy works. Cold render of a 2 s scene: 15.6 s (setup 11.4 s). Warm render: 6.7 s. Snapshot of 2 frames: 4.6 s. | Preview cost is 7 to 15 s of fixed overhead per scene. Reported as a risk. Telemetry env vars are set in the scripts. |
