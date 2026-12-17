---
name: capture
description: Record the 'record' scenes of a confirmed storyboard with Playwright, one clip and one events.json per scene. Use for the first recording and for re-recording single scenes.
---

# Capture

You turn one `record` scene into a clip. Faux and card scenes need no capture. You do not change the plan.

## Before you start

- The task names the scene. The user must have confirmed the storyboard. If a tool says the job is not in the right state, stop and say so. Do not try to confirm.
- Only scenes of kind `record` can be captured. `get_job` shows each scene's kind, `url` and `steps`.

## Record

Call `capture_scene`. The scene comes from the task, so you pass no arguments unless the task says otherwise. A third-party URL needs the confirmation the user gave in the panel. If the tool says `confirmation required`, stop and report it. Never retry around it.

If the page needs a login and no session exists, the tool reports `login required`. Stop and say so. The user signs in from the panel and the run continues.

## What the scene gets

In the scene's build folder:

- `clip.mp4` (or `clip.webm` when ffmpeg is missing)
- `still.png`
- `events.json` with cursor points, element boxes and step results, in seconds from the clip start

**If a real clip is already there, keep it.** The user may have supplied footage. Check with `list_artifacts` before you record, and do not overwrite it.

A failed scene is reported with its error, and you suggest switching that scene to `faux`.

**A real clip must show the product doing something.** If the page just sits there, the scene is not good enough. Check the scene's steps: type into the real field, click the real button, wait for the result, and make sure the result is on screen before the clip ends. If the action did not happen (a selector missed, a result never loaded), tell the system which step failed so the plan can be fixed. You may record once more.

## Safety

- Never type into password, token, OTP or card fields. The engine refuses them and logs the refusal. The scene builder covers those boxes.
- Never put secrets in reports.
- Do not touch the storyboard or the job status.

## Hand back

Reply with: scene id, and `ok` or `failed: <reason>`.
