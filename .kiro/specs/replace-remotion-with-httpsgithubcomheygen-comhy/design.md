# Design: Replace Remotion with HyperFrames

## 1. Summary

Remotion is used in one place: the runtime payload in `remotion/` that the extension copies to `<project>/.director-cut/runtime/`. The extension talks to it only through node scripts that print JSON lines (`bundle-scene.mjs`, `preview.mjs`, `render.mjs`, `ensure-browser.mjs`), so the swap stays inside that folder, the code that calls it (`src/infra`, `src/app/finalCut.ts`, `src/agent`) and the model guidance.

Decisions already made by the user:

- FFmpeg is detected, never installed. A setting gives the path, and setup shows an install hint.
- Old Remotion scenes are deleted on the user's confirmation and rebuilt.
- The look is judged by eye. There is no pixel-diff test.
- The React kit and Stageshow stay as an internal prebuilt bundle. Models write HTML.

Approach in one paragraph: a scene becomes `index.html` (plus optional `scene.js`). The page loads a prebuilt browser bundle `dc-kit.js` (React, the kit, Stageshow and our own frame helpers) and GSAP, both from the runtime and not from a CDN. `DC.mount()` turns `dc-*` tags in the HTML into kit parts and registers one paused GSAP timeline on `window.__timelines`. HyperFrames seeks that timeline frame by frame; each seek re-renders the kit for that frame. HyperFrames lints, snapshots and renders. Previews and the final cut are scene renders joined with FFmpeg.

## 2. Architecture

```
extension (TypeScript)                 runtime/ (copied into the project, run with Node 22.19+)
-----------------------------------    -----------------------------------------------------------
agent/write_scene  -> sceneScan,       check-scene.mjs   lint + syntax + still     (was bundle-scene.mjs)
                      sceneLint        preview.mjs       scene -> mp4 (full size)
infra/sceneTools   -> runner  -------> render.mjs        scenes -> final.mp4
infra/runtimeInstaller                 ensure-browser.mjs  hyperframes browser ensure
infra/setupCheck                       capture.mjs, auth.mjs   (unchanged, Playwright)
app/finalCut       -> manifest         dist/dc-kit.js    prebuilt bundle (built at extension build time)
                                       lib/stage.mjs     temp project builder shared by the scripts
                                       node_modules/     hyperframes, @hyperframes/producer, gsap, playwright
```

Chosen tools from HyperFrames:

| Job | Tool | Why |
|---|---|---|
| Lint | `@hyperframes/lint` (`lintProject`) as a library | Returns findings with file, selector and fix hint. No subprocess to parse. |
| Still and layout facts | `hyperframes snapshot --at <s> --elements <file> --json` | Gives PNGs and the boxes of visible elements. |
| Render | `@hyperframes/producer` (`createRenderJob`, `executeRenderJob`) | Progress callback and `AbortSignal` give the progress lines and the abort the scripts need. |
| Browser | `hyperframes browser ensure` and `browser path` | Fetches the Chrome that HyperFrames renders with. |
| Machine check | `hyperframes doctor --json` | Reports FFmpeg, FFprobe and Chrome. |

Capture (`capture.mjs`, `auth.mjs`) keeps Playwright and its own Chromium. Two browsers are installed. Reusing one for both is not attempted (see section 12).

All child processes get `HYPERFRAMES_NO_TELEMETRY=1`, `DO_NOT_TRACK=1` and `HYPERFRAMES_SKIP_SKILLS=1`, so nothing is sent and no skill is installed in the user's project.

## 3. Scene contract

A scene folder holds:

| File | Who writes it | Content |
|---|---|---|
| `index.html` | model, through `write_scene` | Root composition and scene markup |
| `scene.js` | model, optional | Plain ES module for values that HTML cannot hold (functions, Stageshow scripts) |
| `props.json` | extension | `SceneProps` as today (id, title, brand, fps, width, height, audioSeconds, padding, cues, clip, maskRegions, events) |
| `voice.wav`, `clip.*`, `events.json` | extension | Staged by the extension, as today |

`durationInFrames` stays in `props.json` and is computed by the same function as today. The extension writes the root element, so the model cannot get the timing wrong:

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="dc-kit.css">
</head>
<body>
<div id="stage" data-composition-id="scene-s3" data-start="0"
     data-duration="7.4" data-width="1920" data-height="1080">
  <!-- model writes only the content of this element -->
  <dc-scene-frame>
    <dc-zoom focus="[960,540]" scale="1.4" from="1" to="4">
      <dc-recorded-clip></dc-recorded-clip>
    </dc-zoom>
    <dc-captions></dc-captions>
  </dc-scene-frame>

  <audio id="voice" class="clip" data-start="0" data-duration="6.9" data-track-index="2" src="voice.wav"></audio>
  <script src="vendor/gsap.min.js"></script>
  <script src="vendor/dc-kit.js"></script>
  <script type="module" src="scene.js"></script>
  <script>window.__timelines = window.__timelines || {};
          window.__timelines["scene-s3"] = DC.mount("#stage");</script>
</div>
</body>
</html>
```

The extension template provides everything outside the marked content area. `write_scene` receives only the inner markup and optional `scene.js`; the extension wraps it. This keeps `data-*`, script tags and the audio element out of the model's hands.

### 3.1 `dc-*` tags

`DC.mount` reads the DOM inside the root once and builds a React tree:

- A tag `dc-<kebab>` maps to the kit part named `<Pascal>`. A tag `ss-<kebab>` maps to a Stageshow part. An unknown tag is an error that names the tag.
- An attribute becomes a prop (`focus-x` becomes `focusX`). A value is parsed as JSON when it parses (`[960,540]`, `1.4`, `true`), otherwise it stays a string.
- Plain HTML elements, `style` and `class` pass through unchanged. Text is kept. The nesting is kept as children.
- Props that cannot be JSON (functions, Stageshow `act` scripts) are given in `scene.js`: `DC.props("#login", { script: (a) => ... })`, matched by element `id`.
- `DC.props` and `DC.h(Name, props, ...children)` give full access for the few scenes that need it.

The model's data (`data` in `write_scene`) is read in `scene.js` as `DC.data` (loaded from `props.json`).

## 4. The browser bundle

`runtime/src/` keeps the existing TypeScript for the kit and Stageshow. A new build step bundles it with esbuild into `runtime/dist/dc-kit.js` (IIFE, global `DC`) and `dc-kit.css`.

The build runs when the extension is built (`npm run build:runtime`), and the output is committed into the runtime payload. This has three effects:

- The user's `npm ci` no longer installs React, esbuild, lucide or TypeScript. The runtime's dependencies are `hyperframes`, `@hyperframes/producer`, `gsap` and `playwright`.
- The payload hash used by `runtimeInstaller` includes `dist/`, so a changed kit still triggers a refresh.
- Scene checks no longer type-check, so `tsc` leaves the runtime.

### 4.1 Frame module (`@dc/frame`)

The kit imports from `remotion` in these places: `useCurrentFrame`, `useVideoConfig`, `interpolate`, `spring`, `Sequence`, `Series`, `AbsoluteFill`, `Audio`, `Video`, `Img`, `OffthreadVideo`, `staticFile` and `random`. Each import changes to `@dc/frame`, a module of about 150 lines of our own code with the same signatures:

| Export | Behaviour |
|---|---|
| `FrameProvider` | React context holding `{frame, fps, width, height, durationInFrames}` |
| `useCurrentFrame`, `useVideoConfig` | Read the context |
| `interpolate`, `spring` | Our own implementation: linear and eased mapping with clamp options; a damped-spring step solved per frame with a closed form, so it needs no state |
| `Sequence`, `Series` | Offset the frame in a nested context, render nothing outside the range |
| `AbsoluteFill` | A `div` with `position:absolute; inset:0` |
| `random(seed)` | Seeded hash, so output is reproducible |
| `Video`, `Img`, `Audio` | See 4.2 |

These are written from the documented behaviour, not copied from Remotion's source. The pure logic tests (`camera`, `cards`, `live`, `ducking`) run on the new module unchanged. Spring and interpolate get their own tests with values from the old build recorded as fixtures.

`DC.mount` renders the tree inside `FrameProvider`. The seek function is:

```js
const total = props.durationInFrames;
const state = { f: 0 };
const tl = gsap.timeline({ paused: true });
tl.to(state, { f: total - 1, duration: total / fps, ease: "none",
               onUpdate: () => flushSync(() => root.render(tree(Math.round(state.f)))) }, 0);
flushSync(() => root.render(tree(0)));
return tl; // the template registers it: window.__timelines[id] = DC.mount(...)
```

Only the frame number drives drawing. No clock, no `requestAnimationFrame`, no `Math.random`. Spike 0.1 and 0.2 passed with this shape: the registration sits in the inline template script, because the linter cannot see it inside the bundle.

### 4.2 Media in the tree

HyperFrames needs real `<video>` and `<audio>` elements carrying `data-start`, `data-duration` and `data-track-index`; it extracts frames and mixes audio itself.

- Voice-over: the template places `<audio>` outside the React tree (section 3).
- Recorded clip: `RecordedClip` renders a `<video class="clip" muted playsinline data-start="0" data-duration=... data-track-index="0" src="clip.mp4">` inside the tree, because the camera, zoom and mask wrap it. React keeps this element in place between frames, so it is not remounted. The Playwright `clip.webm` is used as it is (spike 0.3 showed webm and mp4 both render the right frames).
- `Img` renders `<img>`.

Spike 0.3 showed that a `<video>` inside a transformed, clipped parent renders the right frames.

## 5. Runtime scripts

All scripts keep the stdout contract: one JSON object per line, the same exit codes (0, 1, 2, 130), and nothing else on stdout.

### 5.1 `check-scene.mjs <scene-dir> [--no-still] [--frame N] [--frames spec]`

Replaces `bundle-scene.mjs`. Steps, each reporting `{ok:false, stage, errors:[{file,line,column,message}]}` on failure:

1. `stage: "input"`. The folder holds `index.html` and `props.json`.
2. The syntax of `scene.js` is checked by the extension in `sceneScan.ts` before this script runs, so the script has no `syntax` stage and the runtime needs no parser.
3. `stage: "lint"`. `lintProject(stagedDir)`. Each finding becomes `{file, line, column, message: "<code>: <message> Fix: <fixHint>"}`. An `error` finding fails the stage. A `warning` is returned in `warnings` and does not fail it.
4. `stage: "still"`. `hyperframes snapshot <stagedDir> --at "<t>" --json`. Output: `still.png` next to the scene and, with `--frames`, one PNG per requested frame. For each requested frame the script also opens the staged page in Playwright Chromium, seeks the timeline, and calls `DC.probe()` (the kit's `collectProbe`) to get the text boxes, font sizes, marks, window, cursor and ids. Spike 0.4 showed that `snapshot --elements` alone lacks font size and color.

Success line: `{"ok":true,"still":"...","durationInFrames":123,"warnings":[...]}`. The old `bundle` field is dropped.

The scripts share `lib/stage.mjs`. `stage(sceneDir, assets)` builds a temporary project folder `runtime/tmp/<id>/` holding the scene's `index.html`, `scene.js`, staged media, `vendor/gsap.min.js`, `vendor/dc-kit.js` and `dc-kit.css`. It removes the folder on exit and on abort.

### 5.2 `preview.mjs <input.json>`

Same input. Steps: stage, render with the producer at `fps` and size from `props.json` (`quality: "draft"` when `scale < 1`, else `"standard"`), then scale with FFmpeg when `scale` is not 1. Progress stages: `preparing`, `rendering`, `done`.

### 5.3 `render.mjs <manifest.json>`

The manifest keeps its fields. `scenes[].file` changes from a `Scene.tsx` path to the scene folder (`dir`); the rest is the same.

1. For each scene in order: stage, render the scene to `<tmp>/<id>.mp4` with the producer. The scene carries its own voice-over, captions and visuals. Progress is `(sceneIndex + sceneProgress) / count`.
2. Join with FFmpeg's concat demuxer with stream copy. All scenes share codec, size and fps, so no re-encode.
3. If `music` is set, build the ducked music track with FFmpeg: the volume curve comes from `ducking.ts` (`narrationWindows`, `musicVolumeAt`) and is written as a `volume` expression with `eval=frame`, then mixed onto the joined audio with `amix`. Video is copied.
4. Write `output`, remove temp files.

A scene render that failed names the scene in the `error` line. A cancelled run kills the producer through its `AbortSignal`, then FFmpeg, removes `tmp`, and exits 130 inside 5 seconds.

Because scenes render one after the other, a render that fails at scene 6 keeps scenes 1 to 5 in `tmp` only until exit. The final cut does not resume (kept simple).

Re-render of an unchanged scene is cached by the extension (`app/finalCut.ts` already knows `acceptedVersion`): it passes a `cache` path per scene version, and `render.mjs` reuses `<cache>/<id>-v<version>.mp4` when it exists. This makes a second final cut after one rebuild fast.

### 5.4 `ensure-browser.mjs`

Runs `hyperframes browser ensure` and prints `{"type":"done","browser":"hyperframes","path":"..."}`. It does not touch the Playwright Chromium; the existing install step for that stays.

## 6. Extension changes

| Area | Change |
|---|---|
| `src/infra/runtimeInstaller.ts` | Copies `runtime/` (renamed). Hash covers `dist/`, `lib/` and scripts. Detects an old runtime (`node_modules/remotion` present, or `package.json` name `director-cut-remotion`), says so, deletes `node_modules` and reinstalls. Sets `ffmpegPath` on the child PATH. |
| `src/infra/setupCheck.ts` | Rows: Node (22.19 or newer), FFmpeg, FFprobe, Chrome (HyperFrames), runtime install, Playwright browser. FFmpeg row reads `ffmpegPath` or PATH, runs `ffmpeg -version`, and on failure shows `winget install Gyan.FFmpeg` on Windows, `brew install ffmpeg` on macOS, `sudo apt install ffmpeg` on Linux, plus the setting name. |
| `src/infra/sceneTools.ts` | `typecheck` is removed. `bundleAndStill` becomes `checkScene` and runs `check-scene.mjs`. `checkFrames` calls it with `--frames`. The render lock stays. |
| `src/core/ports.ts` | `SceneToolsPort` loses `typecheck`; `bundleAndStill` is renamed. `ProbeData` is filled from snapshot element boxes. The Remotion comments change. |
| `src/agent/sceneScan.ts` | `ALLOWED_IMPORTS` goes. New scan of HTML and `scene.js`: only local `vendor/*`, `scene.js` and staged media may be referenced; no `http(s)://`, `<iframe>`, `<object>`, `<link>` to other hosts; in `scene.js` no `import()`, `eval`, `new Function`, `fetch`, `XMLHttpRequest`, `WebSocket`, `localStorage`, `document.cookie`, `Date.now`, `performance.now`, `requestAnimationFrame`, `setTimeout`, `setInterval`, `Math.random`. Syntax check of `scene.js` (a parse with the `typescript` package that the extension already depends on). |
| `src/agent/sceneLint.ts` | Card rules read `<dc-card-stage>` and the four layout tags instead of JSX. Other rules keep their intent and change their pattern from `<Tag` to `<dc-tag`. |
| `src/agent/tools/sceneTools.ts` | `write_scene` takes `sceneHtml` (inner markup), optional `sceneJs`, `data`, `changes`, `sceneId`. It wraps the markup with the template, writes the files, runs scan, lint and `check-scene`, and returns errors with file and line. |
| `src/agent/prompts/*.md`, `examples.ts` | Rewritten for HTML (section 8). |
| `src/app/finalCut.ts` | Reads `index.html` and `props.json`; the manifest sends `dir`. Refuses with the list of scenes that still hold `Scene.tsx` only. |
| `src/app/jobService.ts`, `sceneBuild.ts`, `sceneReview.ts` | Change the file name and the status text. New action `deleteOldScenes` (section 7). |
| `src/core/config.ts`, `package.json` | New setting `directorCut.ffmpegPath`. The runtime-folder description stops naming Remotion. |
| `src/ui/commands.ts`, webview text | Text changes. A button and a warning banner for old jobs. |
| `src/ui/typeDiagnostics.ts`, `src/agent/vsCodeModelClient.ts` | Remove the TSX diagnostics path if it only serves Scene.tsx; keep it when it is generic. |

## 7. Old jobs

On opening a job, the extension looks for `Scene.tsx` in any accepted or draft scene version folder without an `index.html`. If it finds any:

1. It shows one banner: "This job has scenes from the old video format. They must be rebuilt." with a button "Delete old scenes".
2. On confirm it deletes in each such version folder: `Scene.tsx`, `props.json`, `scene.bundle.mjs`, `still.png`, preview MP4s and render outputs, and sets those scenes to `planned` (not built). It keeps `storyboard`, narration text, `voice.wav`, recorded clips, `events.json` and `chat`.
3. A job store migration bump records that the job was cleaned, so the banner does not return.

Before the user confirms, the final cut is refused with the list of scenes. The undo for the deletion is git: the extension reminds the user that the `.director-cut` folder is in the project's `.gitignore` by default, so the old files are not recoverable after the button; the confirm dialog says so.

## 8. Model guidance

- `kit-api.md` is rewritten: list of `dc-*` tags with their attributes, the `ss-*` tags, `DC.props`, `DC.h`, and one example per scene kind. It states the timeline rule in one line: "Do not write animation code that reads the clock. Use the tags' `from` and `to` attributes, or GSAP on `DC.timeline`."
- A new section "What the page may load" lists the three local scripts.
- `scene-builder.md` and `scene-builder-card.md`: output is `sceneHtml` and optional `sceneJs`. The card prompt stays short.
- `examples.ts` and `get_example`: every example is converted to HTML. Their tests render them (section 10).
- Skills in `skills/scene-builder` and `skills/stageshow` change to match. `stageshow` documents `ss-*` usage.
- Wall-clock bans are in the prompt and enforced by `sceneScan` (R7.4). HyperFrames lint adds its own seek-order rules (`css_transition_used`, `non_deterministic_code`).

GSAP use: the kit exposes `DC.timeline`, the master timeline. A model that wants its own tween adds it to that timeline (`DC.timeline.from("#title", {opacity: 0, y: 40, duration: 0.8}, 1)`). Frame-based kit parts and GSAP tweens then share one clock.

## 9. Setup and failure messages

| Condition | Message |
|---|---|
| Node older than 22.19 | "Node 22.19 or newer is needed for video rendering. Found 20.11. Install a newer Node." |
| FFmpeg missing | "FFmpeg was not found. Install it (`winget install Gyan.FFmpeg`) or set `directorCut.ffmpegPath`." |
| Chrome for HyperFrames missing | "The render browser is not downloaded. Press Install." and the fix command `node ensure-browser.mjs` |
| Lint error | Shown as a scene error with file, line and the HyperFrames fix hint |

`engines.node` in `runtime/package.json` becomes `>=22.19`. The extension itself still starts on any VS Code Node, because it spawns the user's Node.

## 10. Testing

No test calls a model.

| Layer | Tests |
|---|---|
| `src/**` unit | `sceneScan` and `sceneLint` on HTML fixtures; `write_scene` wrapping; old-job detection and delete; setup check rows with fake `ffmpeg`; installer old-runtime detection; final-cut manifest. All old tests that mention `Scene.tsx` are updated, not deleted. |
| `runtime/test` | Keep: `capture`, `auth`, `camera`, `cards`, `live`, `frames`-logic tests (they test pure logic). Replace `bundle-scene`, `render`, `final`, `examples` tests with: `check-scene` (good scene, lint error, missing file, abort), `preview`, `render` (two scenes plus music, determinism: two runs give equal frame hashes via `ffmpeg -f framemd5`), `dc-mount` (tag mapping, JSON attributes, unknown tag error). |
| Sample scenes | One each: card, faux screen, recorded clip, camera move. Their stills go to `runtime/test/out/stills/` and are listed by the test run, for the user to review by eye (R2.4). |
| Integration | The VS Code integration suite keeps its cases and swaps the fixtures; a real render runs only when FFmpeg is on PATH, otherwise the test is reported as skipped with the reason and counts as a gap in the final report (R8.4 forbids a new skip, so CI machines must have FFmpeg; the `ffmpeg` row of setup check is the guard). |

## 11. Spikes (first, before any port)

| Id | Question | Pass means |
|---|---|---|
| 0.1 | Can `@hyperframes/producer` render a page whose frames come from `DC.mount` (React re-render inside a GSAP `onUpdate`), and are two renders identical? | Equal `framemd5` on two runs |
| 0.2 | Does `@hyperframes/lint` accept that page, and what does it flag? | Zero errors, or a short list with a decided answer for each |
| 0.3 | Does a `<video>` inside a transformed and masked React parent render the right frames, and is an MP4 conversion from webm enough? | Frame at 2.0 s matches the source frame at 2.0 s |
| 0.4 | Do `snapshot --elements` boxes carry what the layout checks (`Probe`) need? | The L1 and L2 checks run on boxes alone |
| 0.5 | Do the hyperframes packages install with `npm ci` on Windows, macOS and Linux from a lockfile, with Node 22.19 or newer? | Install and a 1-second test render pass on this machine once FFmpeg is installed |
| 0.6 | Do `hyperframes` and the producer honor `HYPERFRAMES_NO_TELEMETRY` and need no network after install except the browser download? | A render with the network blocked passes |

If 0.1 or 0.2 fails, the fallback is a HyperFrames frame adapter in place of the GSAP proxy tween. If 0.3 fails, `RecordedClip` pre-extracts frames with FFmpeg into images. If 0.4 fails, `check-scene` takes the PNG stats route that `pngStats.ts` already has.

## 12. Risks and open points

- **FFmpeg on this machine.** `ffmpeg` is not installed here, so no real render can run until the user installs it. Spike 0.5 and the render tests wait for that.
- **Two browsers.** Playwright Chromium (capture) and the HyperFrames Chrome are separate downloads. Sharing them is possible only if the producer accepts an executable path; not planned.
- **Remotion-compatible math.** `spring` differs slightly from Remotion's in the last frames of settling. The look is judged by eye (user decision), and the differences found are reported.
- **Old-job deletion is not undoable.** The dialog states this.
- **Preview speed.** A Remotion preview reused a bundle; a HyperFrames render starts a browser per scene. Expect a few seconds more per preview. Measured in spike 0.5 and reported.
- **React stays in the runtime bundle.** This is the user's choice. `dc-kit.js` is about 1 to 2 MB; the producer inlines scripts, so each scene render loads it once.

## 13. Requirement traceability

| Requirement | Sections |
|---|---|
| R1 scenes are compositions | 3, 4.1, 6 |
| R2 kit and Stageshow | 3.1, 4, 4.1, 4.2 |
| R3 preview and still | 5.1, 5.2, 6 |
| R4 final cut | 5.3 |
| R5 setup | 2, 5.4, 6, 9 |
| R6 old jobs | 7 |
| R7 model guidance | 6, 8 |
| R8 Remotion gone | 4, 6, 8, 10 |
| R9 cost | 10, 11 |
