# End-to-end harness: status (2026-12-17)

`npm run test:e2e` builds dist/, installs the real runtime once into `.tmp-runtime/shared` (or `DC_E2E_RUNTIME`),
runs the real-runtime unit test, then runs `test/e2e/run.mjs`. That script starts the fixture app
(`test/e2e/fixture-app/server.mjs`), makes a git workspace whose `director-cut.yaml` sets `runtime.folder` to the
shared runtime, and launches the downloaded VS Code (`.vscode-test`) through Playwright `_electron` at 1440x900
with the real extension and the scripted model (`test/integration/fixtures/fake-lm`, models `script`,
`script-slow`, `script-plain`). The tests run inside the extension host (`test/e2e/suite`). They ask the launcher
through a file channel for real key presses in the quick pick and real window screenshots (`test/e2e/screens/`,
git-ignored). Progress goes to `<ctl>/progress.log` and is printed live. The VS Code log and the workspace are
kept when a group fails.

None of this runs in `npm run check`: vitest only picks up `test/unit`, and `infraReal` skips without `DC_REAL_RUNTIME=1`.

## Passing

| Test | Time |
| --- | --- |
| `01_main` the main path: New Video from this project (Full form, real quick pick) -> brief -> Start -> storyboard with 4 scenes (1 record) -> confirm -> scenes build in order -> each folder has Scene.tsx, props.json, still.png, meta.json, cues.json, a clip for the record scene (from the fixture app) or preview.mp4 -> accept all -> final cut -> final.mp4 > 10 KB, mp4 header duration within 20% of the scene lengths, subtitles.srt/vtt, script.md, storyboard.json | 184.5 s (group 188 s) |
| `test/unit/infraReal.test.ts` (both tests, real runtime) | 77 s |

## Not written yet (variants)

1. pause/resume mid build
2. cancel mid build leaves no child processes
3. kill the extension host mid build, Resume continues (runner already has a `twoPhase` idea; not wired)
4. feedback on one scene rebuilds only that scene and keeps v1
5. login-required record scene (fixture `/login` and `/dashboard` exist, plus the `login` storyboard in `scenes.cjs`)
6. third-party URL modal (the `thirdparty` director script exists in `script.cjs`). The Part 1 risk (explore_url trusts brief.run.url, ownHosts not limited to loopback) is still untested.
7. untrusted workspace
8. model without tool calling (`script-plain` model exists)
9. storyboard custom editor edit path

## Screenshots

Taken in light theme only so far (01 to 08 under `test/e2e/screens/`). I looked at `04-panel-scenes-building.light.png` only.
It looked right: Jobs tree with the building job, the step bar, the scene list with badges, Pause and Cancel. Dark,
high-contrast, Problems panel, storyboard editor and chat view shots are not done. No visual fixes were made.

## Bugs found by the harness and fixed

- `3efadb9` the real `capture.mjs` writes `clip.webm`, but the app only looked for `clip.mp4`, so every real recording failed with "made no clip". Test: `orchestratorBuild.test.ts` "takes the clip.webm the real capture script writes".
- `e414deb` the scene still (`bundle-scene.mjs`) and `preview.mjs` did not stage a clip or voice that `props.json` names next to Scene.tsx, so a recorded scene failed with 404 `clip.webm` (and a voiced faux preview would have failed the same way). Test: `infraReal.test.ts` "a scene with a recorded clip and a voice file...".

## Other findings, not fixed

- A missing recording browser shows Playwright's raw "Executable doesn't exist" error with the hint "switch this scene to Staged". It should point to Check Setup > Install browser.
- A model error (for example a context window that is too small) holds the run, but state.json keeps `building`. Only the panel's run view shows the hold. This looks intended, but anything that reads state.json alone sees a job that is building forever.
