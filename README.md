# Director's Cut for VS Code

Turn the software you built into a narrated demo video, inside VS Code.

Status: under construction. See `.kiro/specs/director-cut-vscode/` for requirements, design and tasks, and `docs/PLAN.md` for the background.

## Demo

[![Watch the Director's Cut demo](docs/demo-preview.gif)](docs/final.mp4)

[Watch the full 1:49 video](docs/final.mp4)

## Install

Build the installer once (or get `director-cut-0.0.1.vsix` from a colleague):

```
npm install
npm run package
```

Install it:

```
code --install-extension C:\path\to\director-cut-0.0.1.vsix --force
```

Or in VS Code: Extensions view, `...` menu, Install from VSIX, pick the file. Restart VS Code afterwards.

Before the first run, install these yourself:

- **Node.js 22.19 or newer** (`winget install OpenJS.NodeJS.LTS`, or [nodejs.org](https://nodejs.org)).
- **FFmpeg and FFprobe**: `winget install Gyan.FFmpeg` on Windows, `brew install ffmpeg` on macOS, `sudo apt install ffmpeg` on Linux. If they are not on `PATH`, set `directorsCut.ffmpegPath` and `directorsCut.ffprobePath`.

First run, in your project:

1. `Ctrl+Shift+P`, then `Director's Cut: Check Setup`. It lists Node, FFmpeg, the video runtime, the recording browser, the voice and the model, each with ok or the fix.
2. Click Install on the runtime item. It installs the [HyperFrames](https://github.com/heygen-com/hyperframes) runtime into `.director-cut/runtime` inside the project and downloads the Chrome it renders with. Nothing is installed globally except that Chrome, which HyperFrames keeps in `~/.cache/hyperframes`.
3. `Director's Cut: New Video`, then pick Full form.

Scenes are plain HTML (`scene.html`, and `scene.js` when needed) that HyperFrames renders frame by frame. See `runtime/README.md` for the scene format and `docs/HYPERFRAMES-NOTES.md` for what is different from before.

### Moving from the Remotion version

Earlier builds rendered with Remotion. After the update, Check Setup asks to Install again: the old runtime is replaced. Jobs made before the update open as they were; a banner offers **Delete old scenes**, which removes the old scene code, stills and previews (it cannot be undone) and marks those scenes for a rebuild. The storyboard, narration, voice, recordings and chat are kept. The final cut waits until every old scene is rebuilt.

## Uninstall

```
code --uninstall-extension pakwai.director-cut
```

This removes the extension only. Project files stay. To free the disk space of a project, run `Director's Cut: Remove Runtime`, or delete `.director-cut/runtime`. Jobs live in `.director-cut/jobs`.

## Models

The crew uses the model you picked: click the model chip at the top of the panel (it shows on every step), the status bar item, or the Chat picker. A change applies to the next step.

Set a fallback so nothing asks you to pick mid-build. In VS Code settings:

```json
{ "directorsCut.model.default": "copilot/gpt-4.1" }
```

Order: the model you picked, then the default, then one Quick Pick. A model that cannot call tools is refused. Per-role models: `directorsCut.model.roleOverrides`.

## Scene quality

What the scene builder gets so that a model with no vision can still make a polished scene. None of it calls a model.

- **Cards** use Stageshow: `CardStage` with `TitleCard`, `StatCard`, `ListCard` or `QuoteCard`. The builder picks a layout by name and fills its props.
- **Recorded scenes** get a camera planned from the clip's events (`AutoCamera`: push in on each click or typing, pan over long quiet stretches) and overlays that aim at events (`ClickRipple`, `CursorTrail`, `StepBadge at="click:2"`). The mask boxes move with the picture.
- **Staged scenes** get live details (`useTyped` with `TextCaret`, `Skeleton`, `Stagger`, `usePress`, `useHover`, `ToastIn`), eight sample data sets (`sampleRows(kind, n)`) and three finished examples the builder can read with `get_example`: `table`, `form`, `dashboard`.
- **Style rules** run when the builder saves a scene. A rule that fails is sent back as text for two rounds, and the scene is kept either way. See `src/agent/sceneLint.ts`.
- **No folder until you use it.** A project that has no `.director-cut` folder does not get one by opening it. The folder is made by the first job or the runtime install. See `docs/DIRECTOR-CUT-FOLDER.md`.

- **Layout checks** render a few frames after each write and tell the builder what is wrong (text under 22 px, empty stage, nothing moving, the window too small) with a text map of the page, so a model that cannot see can still fix it. No model call. Setting: `directorsCut.scene.layoutChecks`.

### Review with AI

On a built scene, press **Review with AI**. A critic model looks at three stills of the scene and writes feedback into the feedback box. You edit it, then press **Send feedback**. Nothing goes to the builder until you do. If the box already has your text, you choose **Replace**, **Add to end** or **Discard**.

- Pick the critic with the critic button on the scene view, or set it for all videos: `"directorsCut.model.roleOverrides": { "critic": "copilot/gpt-4o" }`. One that can see images works best.
- Vision comes from the model's own `imageInput`. A model that says nothing is shown as "vision unknown". Mark one yourself: `"directorsCut.model.visionOverride": { "copilot/gpt-4o": true }`. A model marked no vision reviews from the layout checks and the code, and says so.
- Every review writes `critic-<n>.json` in the scene version folder, with the prompt the critic was given. The scene view links to it and can copy the prompt.
- At most `directorsCut.critic.maxCallsPerJob` reviews per video (default 6). `directorsCut.critic.enabled: false` turns the critic off.
- **Automatic loop** (`directorsCut.critic.autoLoop`, off by default): after each scene is built, a review runs and its feedback is sent by itself. It stops at score 8, when the score does not improve, after 2 rounds per scene, or at the job limit. The scene view shows the counts, the stop reason, Pause and **Stop the loop**. It spends model credit without you in the loop.

### Screenshots in feedback

Paste a screenshot into the feedback box (Ctrl+V), or press **Add image**. Up to 3 PNG or JPEG images, 6 MB each. They are saved in `scenes/<id>/refs/`.

- A builder that can see images gets the pictures with your feedback.
- A builder marked no vision gets notes instead: the critic model describes each screenshot in sizes, hex colors and quoted text. That uses one review. The notes are saved as `reference-notes.txt` in the new version.
- With no model that can see, the scene still builds from your text, and the chat says the pictures were not read.

These parts were checked with unit tests, fake models, local renders and the webview test harness. They have not been tried with a real Bedrock or vision model.

## References

On the Storyboard step you can show the builder what the real app looks like.

- **Whole video**: the card "References for the whole video" above the scenes. Press **Add image**, **Paste (Ctrl+V)**, or **Use folder .director-cut/reference** to copy the images of that folder into the job (the folder itself is only read). Up to 8 images.
- **One scene**: the "References:" row on a scene card, up to 6 images. A scene's own images go first, the project images after them.
- Each thumbnail has an x to remove it. Deleting a scene deletes its images. Images are PNG or JPEG, 6 MB each, and are kept in the job: `refs/project/` and `scenes/<id>/refs-storyboard/`, listed in `refs.json`. Feedback screenshots stay in `scenes/<id>/refs/`.
- The scene view shows "References used: N (a scene, b project)" and how they reach the builder. A builder labelled Vision gets them as images. Any other builder gets notes the critic model writes once and keeps in `reference-notes.json` (a new set of images is read again). Together with the images the builder gets the scene title and narration.
- With no references at all, the builder searches the project as before (`.director-cut/reference`, `docs/demo` and so on).
- The director is told the names of the project images, never the pictures.

These parts were checked with unit tests, fake models and the webview test harness. They have not been tried with a real model.

## Develop
```
npm install
npm run check      # types, lint, unit tests
npm run build      # the extension, the webview and the scene bundle (runtime/dist)
```

Runtime tests (real HyperFrames renders, no model calls; FFmpeg on `PATH` or `DC_FFMPEG_DIR` set):

```
cd runtime
npm ci
npm test
npm run sample-stills   # one still of each scene kind in runtime/test/out/stills
```

Press F5 in VS Code to start an Extension Development Host.
