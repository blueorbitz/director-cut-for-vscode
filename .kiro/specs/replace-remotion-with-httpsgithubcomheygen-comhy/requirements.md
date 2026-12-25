# Requirements: Replace Remotion with HyperFrames

## Introduction

Director's Cut builds a demo video from a storyboard. Each scene is a Remotion React component (`Scene.tsx`) written by a model with the kit in `remotion/src/kit` and the faux-UI library in `remotion/src/stageshow`. The runtime payload in `remotion/` is copied to `<project>/.director-cut/runtime/`. It type-checks and bundles scenes (`bundle-scene.mjs`), renders previews (`preview.mjs`) and renders the final cut (`render.mjs`, `Final.tsx`) with `remotion`, `@remotion/bundler`, `@remotion/renderer`, `@remotion/player`, `@remotion/captions` and `@remotion/media-utils`.

This feature replaces Remotion with [HyperFrames](https://github.com/heygen-com/hyperframes) (Apache 2.0). A HyperFrames scene is plain HTML, CSS and JavaScript with `data-start`, `data-duration` and `data-track-index` attributes and a paused, seekable timeline (GSAP, CSS, WAAPI, Lottie, Three.js or a custom adapter). The renderer seeks each frame in headless Chrome and encodes with FFmpeg.

Remotion has a source-available license with company-size terms. HyperFrames is Apache 2.0, needs no React and no bundler, and its scenes are plain files a weak model can write.

Playwright capture (`capture.mjs`, `auth.mjs`), the Piper voice, the storyboard, the critic loop, the chat, the status bar and the VS Code UI are not part of this change, except where they name Remotion or read scene files.

## Glossary

- **Runtime**: the folder `<project>/.director-cut/runtime/` that the extension installs and runs scripts from.
- **Scene**: one storyboard scene, stored in its own folder under the job.
- **Kit**: the set of ready-made scene parts (camera, cursor, cards, captions, zoom, highlight, callout, live helpers) the scene builder uses.
- **Stageshow**: the faux product UI library in `remotion/src/stageshow`.
- **Final cut**: the single MP4 made by joining all scenes, voice-over and music.

## Requirements

### R1. Scenes are HyperFrames compositions

**User story:** As a user, I want each scene to be a HyperFrames composition, so that the video no longer depends on Remotion.

Acceptance criteria:

1. WHEN a scene is built THEN the scene builder SHALL write an HTML composition (`index.html` plus any local assets) in the scene folder, with a root element carrying `data-composition-id`, `data-width`, `data-height` and `data-start`.
2. THE scene SHALL set its length from its narration or clip duration, and the builder SHALL write that length as `data-duration`.
3. THE scene SHALL expose a paused seekable timeline on `window.__timelines`, so the same frame number always draws the same pixels.
4. THE scene builder SHALL NOT write React, JSX, `.tsx` files or imports from `remotion`. Scenes are HTML plus an optional plain JavaScript file.
5. WHERE a scene is a card, a faux product screen or a recorded clip, THE builder SHALL use the matching kit part for that kind, as it does today.

### R2. The kit and Stageshow work without React

**User story:** As a user, I want the same look and the same kit parts after the swap, so that my videos do not lose quality.

Acceptance criteria:

1. THE kit SHALL provide HyperFrames versions of: `SceneFrame`, `StageSurface`, `RecordedClip`, `Captions`, `Zoom`, `Highlight`, `Callout`, `MaskBox`, `FauxCursor`, `StepBadge`, `Camera`, `AutoCamera`, `CursorTrail`, `ClickRipple`, `CardStage` and its four card layouts, and the live helpers.
2. THE Stageshow browser, app window, dashboard, phone, notification, terminal and bento parts SHALL be usable from scene HTML, with the same sizes and colors as today. They MAY stay React code inside a prebuilt bundle shipped in the runtime, as long as no scene file contains React and no Remotion package is loaded.
3. THE pure logic in `cameraLogic.ts`, `cardLogic.ts`, `liveLogic.ts`, `ducking.ts` and the clip-event frame math SHALL keep its current tests and results.
4. THE look of each kit part SHALL be judged by eye, with no pixel-diff test against Remotion. WHEN the sample scenes are rendered THEN the stills SHALL be saved to a folder so the user can review them, and each part SHALL keep the same layout, sizes and colors as the old kit as far as the stills show.
5. THE frame-based motion helpers the kit uses (current frame, `interpolate`, `spring`, sequences) SHALL come from a small runtime module of our own, driven by the HyperFrames timeline, so the same frame always draws the same pixels.
6. THE kit SHALL be documented to the scene builder in `kit-api.md` with HyperFrames usage, and `kit-api.md` SHALL NOT mention React props.

### R3. Preview and still checks keep working

**User story:** As a user, I want to see each scene and a still image of it, so that I can review and the critic can check it.

Acceptance criteria:

1. WHEN a scene is built THEN the runtime SHALL lint the composition with the HyperFrames linter and report each problem as a file, line and message, in the same JSON shape `bundle-scene.mjs` reports today.
2. WHEN lint passes THEN the runtime SHALL render a still PNG at a chosen frame (default: the middle frame).
3. WHEN the user opens a scene THEN the extension SHALL show a preview video of that scene at full size, as it does today.
4. THE runtime SHALL stop an abort (SIGTERM or SIGINT) within 5 seconds, close Chrome and remove temp files, and exit with code 130.
5. THE existing level-1 and level-2 scene checks (`sceneCheck/l1.ts`, `l2.ts`) and `sceneLint.ts` SHALL run on HyperFrames scenes, with rules that named TSX or Remotion changed to match HTML.

### R4. Final cut renders with HyperFrames

**User story:** As a user, I want the final MP4 to be made by HyperFrames, so that I can drop Remotion.

Acceptance criteria:

1. WHEN the user starts the final cut THEN `render.mjs` SHALL accept the current manifest (output, fps, width, height, scenes, music) and render the scenes in order to one MP4.
2. THE final cut SHALL mix each scene's voice-over and the music, and SHALL lower the music under speech as `ducking.ts` does today.
3. THE final cut SHALL draw captions from the same subtitle cues the extension makes today.
4. THE render SHALL print progress as JSON lines (`bundling` is replaced by `preparing`, then `rendering`, then `done`) and an error as a final `{"type":"error",...}` line.
5. THE output SHALL be 1920x1080 at 30 fps by default, and the manifest SHALL still allow another size and frame rate.
6. WHEN the same manifest and inputs are rendered twice THEN the two videos SHALL have identical frames.

### R5. Setup installs what HyperFrames needs

**User story:** As a user, I want setup to tell me what is missing and fix it, so that I do not debug the toolchain.

Acceptance criteria:

1. THE runtime installer SHALL install the HyperFrames packages the runtime needs with `npm ci` and a lockfile, and SHALL remove every Remotion package from `remotion/package.json` and the lockfile.
2. WHEN Node is older than the version HyperFrames requires (22.19 or newer) THEN setup check SHALL say so in plain words and name the version found.
3. WHEN FFmpeg is not found THEN setup check SHALL say so, say what to install, and show how to point the extension at an FFmpeg path with a setting.
4. THE extension SHALL NOT download a Remotion browser; `ensure-browser.mjs` SHALL fetch the Chrome that HyperFrames renders with, or reuse the Playwright Chromium, whichever the design picks, and SHALL report which one it used.
5. THE setup check SHALL list Node, FFmpeg, Chrome and the runtime install as separate lines, each with ok or the fix.
6. THE minimum Node in `engines` for the runtime SHALL be raised to match HyperFrames.

### R6. Jobs made before the change are rebuilt

**User story:** As a user, I want old jobs to open and tell me what to do, so that the swap does not leave broken scenes.

Acceptance criteria:

1. WHEN a job has scenes made with Remotion (`Scene.tsx`) THEN the extension SHALL still show its brief, storyboard and narration.
2. WHEN such a job is opened THEN the extension SHALL tell the user once that its scene files are from the old format, and SHALL offer a button that deletes the old scene files (`Scene.tsx`, `props.json`, old bundles, stills, previews and renders) and marks those scenes as not built.
3. WHEN the user confirms THEN the extension SHALL delete only those scene build files, and SHALL keep the storyboard, narration text, voice-over audio, recorded clips, events files and job chat.
4. WHEN the user starts the final cut on a job that still has an old scene THEN the extension SHALL list those scenes and SHALL NOT render a partial video.
5. THE runtime installer SHALL detect an old runtime (Remotion `package.json`) and replace it with the new one after telling the user.
6. THE extension SHALL NOT keep a Remotion renderer or a `legacy` folder.
### R7. Model guidance matches the new format

**User story:** As a user, I want weaker and stronger models to write good scenes, so that quality does not fall.

Acceptance criteria:

1. THE scene-builder prompts, the card prompt, the examples (`examples.ts`, `get_example`), the `scene-builder` skill and `stageshow` skill SHALL describe HyperFrames scenes and SHALL NOT mention Remotion or React.
2. THE `write_scene` tool SHALL take the scene HTML, an optional `scene.js`, and the same `data` and `changes` fields it takes today, in place of the full `Scene.tsx`.
3. THE `write_scene` tool SHALL run lint and the card rules on HTML and return errors with file and line, so a model can fix them.
4. THE builder SHALL tell models to use GSAP or CSS through the paused timeline only, and the lint SHALL reject wall-clock animation (`setTimeout`, `requestAnimationFrame`, `Date.now` driving motion, unseeded `Math.random`).
5. THE scene HTML SHALL load libraries from the local runtime, not from a CDN, so that a render works offline.

### R8. Remotion is gone

**User story:** As a user, I want no Remotion code or license left, so that the project is clean.

Acceptance criteria:

1. WHEN the work is done THEN `package.json` files, lockfiles, source, prompts, skills, docs, tests, webview text and the status text SHALL contain no reference to Remotion except one migration note in the README and the old-job handling in R6.
2. THE runtime folder SHALL be renamed from `remotion/` to `runtime/`, and all paths in the installer and tests SHALL use the new name.
3. `NOTICE.md` and license files SHALL list HyperFrames (Apache 2.0) and keep the Stageshow and brand-icon notices.
4. THE unit tests, the integration tests and the runtime tests SHALL pass, with no skipped test added by this change.

### R9. Cost and effort stay low

**User story:** As a user with a small model budget, I want checks that do not call a model, so that testing the swap costs nothing.

Acceptance criteria:

1. THE new runtime tests SHALL render sample scenes from fixtures and SHALL NOT call any model.
2. THE sample scenes SHALL include one scene of each kind: card, faux screen, recorded clip, and a camera move.
3. WHEN HyperFrames cannot render a kit part the same way as before THEN the difference SHALL be listed in the final report, not hidden.

## Out of scope

- Playwright capture and login (`capture.mjs`, `auth.mjs`).
- Voice providers and Piper.
- HyperFrames Studio, cloud render, AWS Lambda render, `hyperframes share` and any HeyGen account feature.
- New storyboard, critic or chat features.
- Converting old `Scene.tsx` files by script. Old scene files are deleted and the builder makes new ones.

## Assumptions

- The packages `hyperframes`, `@hyperframes/producer` and `@hyperframes/engine` can be run from the runtime as a library or CLI with JSON output. The design phase checks this with a spike.
- The extension already runs on Node 22 on this machine (v22.23.5). FFmpeg is not installed on this machine now.
