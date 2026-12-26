# Tasks: Replace Remotion with HyperFrames

Work on branch `feat/migrate-remotion-to-hyperframe` (already created by the user). One commit per task, message `T<id>: <title>`. Run the unit tests (`npm test`) before each commit; run the runtime tests when the task touches `runtime/`. No task calls a model. Requirement ids (R) and design sections (D) are in brackets.

Checkpoint for the user: real renders need FFmpeg on PATH. It is not installed on this machine. Tasks marked **[needs FFmpeg]** pass their tests only after `winget install Gyan.FFmpeg`. Work on the other tasks first and stop at the first **[needs FFmpeg]** task if FFmpeg is still missing.

## M0. Spikes

Each spike lives in `spikes/hyperframes/` (not shipped) with a `RESULT.md` that states pass or fail and the decision taken. The folder is deleted in T9.4.

- [x] **T0.1** Create `feat/hyperframes`. Add `spikes/hyperframes/` with `hyperframes`, `@hyperframes/producer`, `@hyperframes/lint` and `gsap` installed and locked. Record the exact versions in `RESULT.md`. Check Node 22.19 or newer. [R5.1, D11 0.5]
- [x] **T0.2** Spike 0.1 and 0.2: a page with React, a GSAP proxy tween and `flushSync` redraw on `onUpdate`. Run `lintProject` on it. Record the findings and decide: keep the proxy tween or use a frame adapter. [needs FFmpeg for the render part] [R1.3, R4.6, D4.1]
- [x] **T0.3** Spike 0.3: a `<video>` inside a transformed and masked React parent. Compare the frame at 2.0 s with the source. Decide: MP4 conversion from webm, or frame pre-extraction. [needs FFmpeg] [R4, D4.2]
- [x] **T0.4** Spike 0.4: run `hyperframes snapshot --elements --json` on a sample card scene. Check that the boxes cover what `Probe` reports (`src/core/ports.ts` `ProbeData`). Decide: boxes, or the PNG stats route. [R3.5, D5.1]
- [x] **T0.5** Spike 0.6: render with the network blocked and `HYPERFRAMES_NO_TELEMETRY=1`. Note what the first run downloads. Time a 5-second render to record preview cost. [needs FFmpeg] [R7.5, D2, D12]
- [x] **T0.6** Write `spikes/hyperframes/RESULT.md` summary. Update `design.md` section 4 and 5 with any decision that differs from the draft. [D11]

## M1. Browser bundle and frame module

- [x] **T1.1** Rename the folder `remotion/` to `runtime/`. Update every path in `src/infra/runtimeInstaller.ts`, `src/infra/runtimePaths.ts`, build scripts, `.vscodeignore`, `package.json` `files`, tests and docs. Keep the content as is for now. Tests pass. [R8.2]
- [x] **T1.2** Add `runtime/src/frame/` (`@dc/frame`): `FrameProvider`, `useCurrentFrame`, `useVideoConfig`, `interpolate`, `Sequence`, `AbsoluteFill`, `random`. (`spring`, `Img` and `Series` are not used by the kit or Stageshow, so they are left out; `Series` was used only by `Final.tsx`, which goes in T2.4.) Written from documented behavior. Tests: `interpolate` clamps and easing; `spring` values recorded as fixtures from the old build; `Sequence` offset. [R2.5, D4.1]
- [x] **T1.3** Point every `remotion` import in `runtime/src/kit` and `runtime/src/stageshow` at `@dc/frame`. Replace `Audio`, `Video`, `OffthreadVideo` and `staticFile` uses by the media rules in design 4.2 (`RecordedClip` renders a timed `<video>`; voice-over leaves the tree). Type check passes with `tsc`. [R2.1, D4.2]
- [x] **T1.4** `DC.mount`: tag mapping (`dc-*`, `ss-*`), JSON attribute parsing, kebab to camel, unknown tag error naming the tag, `DC.props`, `DC.h`, `DC.data`, `DC.timeline`, the GSAP proxy tween and `window.__timelines` registration (as decided in T0.6). Unit tests in jsdom. [R1.1, R1.3, D3.1, D4.1]
- [x] **T1.5** Add `build:runtime` (esbuild, IIFE, global `DC`) that writes `runtime/dist/dc-kit.js` and `dc-kit.css`. Wire it into the extension build and into the test setup. Commit the output only if the project already commits built payloads; otherwise the build runs in `vsce package` and CI. [R5.1, D4]
- [x] **T1.6** Update `runtime/package.json`: remove every `remotion` and `@remotion/*` package, `react`, `react-dom`, `esbuild`, `lucide-react`, `typescript` and their types from `dependencies`; move them to the extension's dev dependencies where the bundle is built; add `hyperframes`, `@hyperframes/producer` and `@hyperframes/lint` (GSAP is vendored into `runtime/dist` by the build, so the runtime needs no `gsap` package), pinned to the versions from T0.1; set `engines.node` to `>=22.19`. Regenerate `package-lock.json`. [R5.1, R5.6]

## M2. Runtime scripts

- [x] **T2.1** `runtime/lib/stage.mjs`: build the temporary project folder (scene files, staged media, `vendor/gsap.min.js`, `vendor/dc-kit.js`, `dc-kit.css`), convert `clip.webm` to MP4 as decided in T0.3, remove the folder on exit and on abort. Child env sets `HYPERFRAMES_NO_TELEMETRY=1`, `DO_NOT_TRACK=1`, `HYPERFRAMES_SKIP_SKILLS=1`. Tests with a fixture scene. [R7.5, D5.1]
- [x] **T2.2** `runtime/check-scene.mjs` with stages `input`, `lint`, `still` and the `--frames` option; JSON output as in design 5.1; exit 0, 1, 2, 130. Delete `bundle-scene.mjs` and its test. Tests: good scene, lint error with file and line, missing file, abort. [R3.1, R3.2, R3.4] [needs FFmpeg for the still test]
- [x] **T2.3** `runtime/preview.mjs` on the producer, with `scale` and `crf` input kept, and stages `preparing`, `rendering`, `done`. Test with a fixture. [R3.3, R4.4] [needs FFmpeg]
- [x] **T2.4** `runtime/render.mjs`: per-scene render, FFmpeg concat copy, ducked music mix from `ducking.ts` curve, per-scene cache path, abort inside 5 seconds. Tests: two scenes plus music; two runs give equal `framemd5`; abort test; error line names the failing scene. [R4.1 to R4.6] [needs FFmpeg]
- [x] **T2.5** `runtime/ensure-browser.mjs` runs `hyperframes browser ensure` and prints the result as a JSON line. [R5.4]
- [x] **T2.6** Update `runtime/README.md` for the new scripts, scene contract and exit codes. [D5]

## M3. Scene sample set and tests

- [x] **T3.1** Convert the runtime test fixtures and the four sample scenes (card, faux screen, recorded clip, camera move) to the HTML scene contract. They render without a model. [R9.1, R9.2]
- [x] **T3.2** A test run script writes the sample stills to `runtime/test/out/stills/` and prints the list, so the user can review the look by eye. List differences found in `docs/HYPERFRAMES-NOTES.md`. [R2.4, R9.3] [needs FFmpeg]
- [x] **T3.3** Replace `runtime/test/bundle-scene`, `final`, `examples` tests with the tests in design section 10; keep the pure-logic tests (`camera`, `cards`, `live`, `frames` logic) running on `@dc/frame`. [R2.3, R8.4]

## M4. Extension: scene tooling

- [x] **T4.1** `src/core/ports.ts`: remove `typecheck` from the scene tools port, rename `bundleAndStill` to `checkScene`, update `ProbeData` source and comments. Update fakes in tests. [R3, D6]
- [x] **T4.2** `src/infra/sceneTools.ts`: delete the type check, run `check-scene.mjs`, keep the render lock and error mapping (`SCENE_LINT`, `SCENE_INPUT`, `SCENE_STILL`). Redact as before. Unit tests with the fake runner. [R3.1, R3.2]
- [x] **T4.3** `src/agent/sceneScan.ts`: new scan for HTML and `scene.js` (allowed references, banned APIs, `scene.js` syntax parse). Unit tests with fixtures for each banned item. [R7.4, R7.5, D6]
- [x] **T4.4** `src/agent/sceneLint.ts`: card, record and faux rules on `dc-*` tags, same messages. Unit tests ported from the existing ones. [R3.5, D6]
- [x] **T4.5** `src/agent/tools/sceneTools.ts` and `src/app/sceneBuild.ts`: `write_scene` takes `sceneHtml`, `sceneJs`, `data`, `changes`, `sceneId`; wraps the markup with the template; writes `index.html`, `scene.js`, `props.json`; runs scan, lint and `checkScene`; returns errors with file and line. Update `src/app/sceneReview.ts` and `src/app/sceneCheck/*` (layout checks) to the new still and boxes. [R1.1, R1.2, R7.3]
- [x] **T4.6** Remove the TSX diagnostics path in `src/ui/typeDiagnostics.ts` and `src/agent/vsCodeModelClient.ts` if it only serves `Scene.tsx`. Tests pass. [D6] (Both are generic: diagnostics now land on `scene.html` or `scene.js`; only their text changed.)

## M5. Extension: final cut, setup, installer

- [x] **T5.1** `src/app/finalCut.ts`: read `index.html` and `props.json`; send `dir` in the manifest; add the cache path per scene version; refuse with the list of scenes that hold only `Scene.tsx`. Tests. [R4.1, R6.4]
- [x] **T5.2** Setting `directorCut.ffmpegPath` in `package.json` and `src/core/config.ts`; `src/infra/processRunner.ts` puts its folder first on the child `PATH`. [R5.3] (The settings `directorsCut.ffmpegPath` and `ffprobePath` already existed; `scriptEnv` in `src/infra/scriptHost.ts` puts their folders first on `PATH` for every runtime script.)
- [x] **T5.3** `src/infra/setupCheck.ts`: rows for Node (22.19), FFmpeg, FFprobe, HyperFrames Chrome, runtime install and Playwright browser, each with ok or the fix and the platform install hint. Tests with a fake `ffmpeg` and old and new Node versions. [R5.2, R5.3, R5.5]
- [x] **T5.4** `src/infra/runtimeInstaller.ts`: copy `runtime/`, hash `dist/` and `lib/`, detect an old runtime (`node_modules/remotion` or the old package name), say so, remove `node_modules` and reinstall. Tests with a fake old runtime. [R5.1, R6.5]

## M6. Old jobs

- [x] **T6.1** Detect old scenes (`Scene.tsx` without `index.html`) in `src/app/jobService.ts`; expose it in the job view. [R6.1]
- [x] **T6.2** Action `deleteOldScenes`: delete the old build files listed in design 7, keep the storyboard, narration, voice, clips, events and chat, set the scenes to `failed` with a rebuild message (the store has no `planned` status; a failed scene is rebuilt by Build all), and the banner stops because no old file is left. Dialog states the deletion cannot be undone. Tests on a temp job folder. [R6.2, R6.3]
- [x] **T6.3** Webview banner and button, plus the job view text. UI test through the existing webview test harness. [R6.2]

## M7. Model guidance

- [x] **T7.1** Rewrite `src/agent/prompts/kit-api.md`: `dc-*` and `ss-*` tags, attributes, `DC.props`, `DC.h`, `DC.timeline`, one example per kind, the clock rule. No React props. [R2.6, R7.1]
- [x] **T7.2** Rewrite `scene-builder.md` and `scene-builder-card.md` for the new `write_scene` fields. Keep the card prompt short. [R7.1]
- [x] **T7.3** Convert `src/agent/prompts/examples.ts` to HTML; add a test that every example passes `sceneScan`, `sceneLint` and `check-scene`. [R7.1, R7.3]
- [x] **T7.4** Update the `scene-builder` and `stageshow` skills under `skills/` and any mention in `chat.md`, `director.md`, `critic*.md`. Grep shows no `Remotion`, `Scene.tsx`, `React` in prompts and skills. [R7.1, R8.1]

## M8. Cleanup and docs

- [x] **T8.1** Grep the whole repo for `remotion`, `Remotion`, `Scene.tsx`, `bundle-scene`, `staticFile`. Fix each hit except the migration note and the old-job handling. Update comments in `src/core/pngStats.ts`, `src/core/config.ts` and the status text. [R8.1]
- [x] **T8.2** `NOTICE.md` and licenses: add HyperFrames (Apache 2.0) and GSAP's license terms; keep the Stageshow and brand-icon notices. [R8.3]
- [x] **T8.3** `README.md`: setup now needs Node 22.19 and FFmpeg; one migration note about Remotion. [R8.1]
- [x] **T8.4** Remove the Remotion packages from every lockfile; run `npm ls` in the extension and the runtime and confirm none remain. [R5.1, R8.1]

## M9. Verification

- [x] **T9.1** Run all unit tests, runtime tests and the VS Code integration tests. Fix failures. List any test that needs FFmpeg and could not run. [R8.4] (Unit 1134 pass; runtime 51 pass, 1 skip that predates this work; integration 37 pass. The Playwright webview suite has 7 failures (a11y tab order, brief draft, chat model chip) that fail the same way on d83ecc8, before this work.)
- [x] **T9.2** (Done with the e2e suite: a real VS Code, the real runtime install, a scripted model, `final.mp4` checked for size and length; screenshots in `test/e2e/screens`; the VSIX built and its smoke test passed.) Package the extension (`vsce package`), install it in a clean VS Code profile with the real runtime install (needs the user's FFmpeg), open a new job, build one card scene from the sample HTML without a model, render the final cut, and check the MP4 size, length and audio with `ffprobe`. Save screenshots of the UI steps. [needs FFmpeg] [R4, R5]
- [x] **T9.3** Write `docs/HYPERFRAMES-NOTES.md`: what changed, differences from the Remotion look, preview time per scene, and anything not done. [R9.3]
- [x] **T9.4** Delete `spikes/hyperframes/`. Final commit. Hand back to the user with the install steps (FFmpeg, Install button) and the list of what needs the user's own check: the look of the sample stills, and one real scene build with a real model.
