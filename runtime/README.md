# Director's Cut runtime payload

The extension copies this folder to `<project>/.director-cut/runtime/`, runs `npm ci` there
and runs the scripts below with Node 22.19 or newer, with the runtime folder as the working directory.
Scenes are rendered with [HyperFrames](https://github.com/heygen-com/hyperframes) (Apache 2.0), which needs FFmpeg and
FFprobe on `PATH`.
Set `PLAYWRIGHT_BROWSERS_PATH` to a folder inside the runtime (for example `runtime/browsers`)
and run `npx playwright install chromium` once for `capture.mjs` and `auth.mjs`.
`node ensure-browser.mjs` fetches the Chrome HyperFrames renders with.

`dist/` is built by the extension (`npm run build:runtime` in the extension): `dc-kit.js` (the scene kit, Stageshow and
React as one browser script, global `DC`), `dc-kit.css` and `gsap.min.js`. The runtime itself has no React and no bundler.

Every script prints JSON, one object per line, on stdout. Nothing else is written to stdout.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | ok |
| 1 | error (a final `{"type":"error",...}` line says why) |
| 3 | cancelled by the user (`auth.mjs` only) |
| 42 | login required (`capture.mjs` only) |
| 130 | aborted by SIGTERM or SIGINT. Browsers are closed and temp files removed first. On Windows `kill()` ends a process without running handlers, so the extension should kill the process tree there. |

## capture.mjs

`node capture.mjs <input.json>`

```json
{ "url": "http://localhost:3000/", "outDir": "/abs/out",
  "steps": [ { "action": "goto", "url": "/x" }, { "action": "click", "selector": "#go" },
             { "action": "type", "selector": "#q", "text": "hello" },
             { "action": "scroll", "y": 600 }, { "action": "wait", "ms": 800 } ],
  "viewport": { "width": 1920, "height": 1080 },
  "authState": "/abs/auth/state.json", "masks": [".email"], "maskStyle": "blur",
  "headless": true, "stepTimeoutMs": 15000, "defaultWaitMs": 800 }
```

- `steps`: `goto` (`url`, relative to `url`), `click` (`selector`), `type` (`selector`, `text`),
  `scroll` (`y` pixels, or `selector` to scroll into view), `wait` (`ms`, or `selector` to wait until visible).
  A first step that is not `goto` makes the script open `url` first.
- `maskStyle`: `blur` or `box`. Masks are CSS injected into every document before it renders and again
  after each navigation. Password inputs and `[data-secret]` are always masked.
- Typing into an input whose type is `password`, whose autocomplete is a password, or whose name, id or
  aria-label matches `/pass(word)?|secret|token|api[_-]?key/i` is refused: nothing is typed.

Output files in `outDir`: `clip.webm`, `still.png`, `events.json`
(`{version, viewport, events:[{t, action, selector, bbox, ...}]}`; `t` is seconds from the start of the video,
`bbox` is `{x,y,width,height}` in CSS pixels). `events.json` is also written on failure.

stdout lines:

```
{"type":"progress","percent":42,"stage":"step 2/4: click"}
{"type":"done","clip":"...","still":"...","events":"..."}
{"type":"error","code":"SECRET_FIELD_REFUSED","message":"..."}
```

Error codes: `BAD_INPUT`, `BAD_STEP`, `STEP_FAILED`, `AUTH_STATE_MISSING`, `SECRET_FIELD_REFUSED`,
`LOGIN_REQUIRED` (exit 42), `ABORTED` (exit 130), `CAPTURE_FAILED`.

Login detection: after a `goto` or `click`, if the URL path matches `/login|signin|sign-in|auth/i`, and an
`authState` was given or a password input is visible, the script exits with 42. A step that targets or starts
on a login page on purpose (for example recording the login screen) is not treated as a redirect.
Cookie and token values are never printed.

## auth.mjs

`node auth.mjs <input.json>` with `{ "loginUrl": "http://...", "statePath": "/abs/auth/state.json", "viewport": {"width":1280,"height":800} }`

Opens a headed Chromium on `loginUrl`. stdin takes one JSON line: `{"cmd":"save"}` or `{"cmd":"cancel"}`.
Closing stdin counts as cancel.

```
{"type":"ready"}
{"type":"saved","path":"..."}     exit 0 (state written with context.storageState, parent folder created)
{"type":"cancelled"}              exit 3 (cancel command, stdin closed, or the user closed the browser)
{"type":"error","message":"..."}  exit 1
```

The state file is never read or printed. `DC_AUTH_HEADLESS=1` runs headless, for tests only.

## Scene folder

A scene folder holds:

| File | Written by | Content |
|---|---|---|
| `scene.html` | the scene builder | The scene markup: what goes inside the composition root |
| `scene.js` | the scene builder, optional | A plain script (no `import`): `DC.props`, `DC.component`, `DC.animate` |
| `props.json` | the extension | `SceneProps` (`src/kit/types.ts`): fps, size, `durationInFrames`, cues, `audio`, `clip`, events |

`lib/stage.mjs` turns it into a HyperFrames project in `tmp/stage-*`: `index.html` with the composition root
(`data-composition-id="scene"`, `data-duration` from `durationInFrames`), the voice as a timed `<audio>` clip, the props
as JSON, `vendor/` and `assets/`. CSS transitions and animations are off on the stage, so a frame looks the same on
every render. `DC.mount` (`src/mount.tsx`) reads the markup: `dc-*` tags are kit parts, `ss-*` tags Stageshow parts,
`x-*` tags parts made with `DC.component`. Attributes are props; a value that parses as JSON is that value, and
`$scene.cues` or `$data.rows` reads from the props or the scene data.

## check-scene.mjs

`node check-scene.mjs <scene-dir> [--no-still] [--frame N]` lints the staged page with `@hyperframes/lint` and renders
`still.png` (the middle frame by default) with `hyperframes snapshot`. One JSON line on stdout:

```
{"ok":true,"still":"...","durationInFrames":123,"warnings":[{"file":"scene.html","line":2,"column":0,"message":"..."}]}
{"ok":false,"stage":"input|lint|still|aborted","errors":[{"file":"scene.html","line":3,"column":0,"message":"code: message Fix: hint"}]}
```

Lint findings in the scene markup carry their line in `scene.html`. Lint errors fail the check; warnings do not.

`--frames 15,45:j` renders those frames into `<scene-dir>/check` for the layout checks: a PNG each, a JPEG at two thirds
size for a frame marked `:j`, and a probe of the page read in Playwright Chromium (`DC.probe`: text boxes, font sizes,
live-detail marks, window, cursor, `data-dc-id` boxes):

```
{"ok":true,"frames":[{"frame":15,"png":"...","probe":{...}},{"frame":45,"png":"...","jpg":"...","probe":{...}}]}
```

Exit 0 on success, 1 on failure, 2 on usage error, 130 when aborted.

## preview.mjs

`node preview.mjs <input.json>` with `{ "sceneDir": "/abs/scene", "output": "/abs/preview.mp4", "scale": 1, "crf": 20,
"assets": { "audio": "/abs/voice.wav", "clip": "/abs/clip.webm" } }` renders one scene. `assets` wins over the files
`props.json` names. Same stdout lines and exit codes as `render.mjs`.

## render.mjs

`node render.mjs <manifest.json>`

```json
{ "output": "/abs/final.mp4", "fps": 30, "width": 1920, "height": 1080,
  "scenes": [ { "id": "s1", "dir": "/abs/scene", "props": {}, "assets": { "audio": "/abs/voice.wav", "clip": "/abs/clip.webm" },
                "cache": "/abs/cache/s1-v2.mp4" } ],
  "music": { "file": "/abs/music.mp3", "volume": 0.25, "duckedVolume": 0.08 } }
```

Each scene is rendered on its own (voice and captions are part of the scene) and the scenes are joined with a stream
copy. The music is mixed under the joined audio and lowered under speech with the curve of `src/ducking.ts`. A scene
with `cache` reuses that file when it exists and writes it after a render. Audio is MP3, because VS Code webviews
cannot play AAC.

```
{"type":"progress","percent":42,"stage":"preparing|rendering|done"}
{"type":"done","output":"..."}
{"type":"error","message":"Scene s3 failed to render: ..."}
```

## ensure-browser.mjs

`node ensure-browser.mjs` runs `hyperframes browser ensure` and prints
`{"type":"done","browser":"hyperframes","path":"..."}`. Capture keeps its own Playwright Chromium.

## Privacy

Every HyperFrames call runs with `HYPERFRAMES_NO_TELEMETRY=1`, `DO_NOT_TRACK=1` and `HYPERFRAMES_SKIP_SKILLS=1`: no
usage data is sent and no agent skills are written into the project. Scenes load GSAP and the kit from `vendor/`, so a
render needs no network.

## Tests

`npm test` runs `node --test "test/*.test.mjs"`. The render tests need FFmpeg and FFprobe on `PATH`, or
`DC_FFMPEG_DIR` set to a folder that holds them; without them they fail with that reason. Chromium for Playwright must
be installed (`PLAYWRIGHT_BROWSERS_PATH=./.browsers npx playwright install chromium`); the tests use `./.browsers` when
the variable is not set. `dist/` is built from the extension checkout when it is missing.