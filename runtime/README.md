# Director's Cut runtime payload

The extension copies this folder to `<project>/.director-cut/runtime/`, runs `npm ci` there
and runs the scripts below with Node, with the runtime folder as the working directory.
Set `PLAYWRIGHT_BROWSERS_PATH` to a folder inside the runtime (for example `runtime/browsers`)
and run `npx playwright install chromium` once for `capture.mjs` and `auth.mjs`.
`node ensure-browser.mjs` fetches the browser Remotion renders with.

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

## bundle-scene.mjs

`node bundle-scene.mjs <scene-dir> [--no-still] [--frame N]` checks types, bundles `Scene.tsx` with `props.json`
and renders a still. One JSON line on stdout:

```
{"ok":true,"bundle":"...","still":"...","durationInFrames":123}
{"ok":false,"stage":"typecheck|bundle|still|input|aborted","errors":[{"file":"","line":1,"column":1,"message":""}]}
```

Exit 0 on success, 1 on failure, 2 on usage error, 130 when aborted.

## render.mjs

`node render.mjs <manifest.json>`

```json
{ "output": "/abs/final.mp4", "fps": 30, "width": 1920, "height": 1080,
  "scenes": [ { "id": "s1", "file": "/abs/Scene.tsx", "props": {}, "assets": { "audio": "/abs/voice.wav", "clip": "/abs/clip.mp4" } } ],
  "music": { "file": "/abs/music.mp3", "volume": 0.25, "duckedVolume": 0.08 } }
```

```
{"type":"progress","percent":42,"stage":"bundling|rendering|done"}
{"type":"done","output":"..."}
{"type":"error","message":"..."}
```

## Tests

`npm test` runs `node --test "test/*.test.mjs"`. Chromium for Playwright must be installed
(`PLAYWRIGHT_BROWSERS_PATH=./.browsers npx playwright install chromium`); the tests use `./.browsers` when the
variable is not set. The first Remotion test downloads Remotion's own headless browser.
