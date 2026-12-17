# Requirements: Director's Cut for VS Code

Status: APPROVED (2026-12-17), with the runtime change in R1.4. Phase 1 of 3 (requirements, design, tasks).
Inputs: `docs/PLAN.md`, `docs/mockups/index.html` (approved), spike results in the plan, and the Kiro Crew app at `C:\Users\PakWai\Documents\JsWorkspace\director-cut` (v0.4.0) as the behaviour reference.

## Introduction

Director's Cut for VS Code lets a developer turn software they built into a narrated demo video. The developer describes the video, reviews a short storyboard, confirms it, watches each scene get built, gives feedback, and renders `final.mp4` with subtitles. Work happens inside VS Code, uses the Chat view and model picker the developer already has (Copilot at work, any external provider for personal use), and stores everything in the project folder.

## Glossary

- **Job**: one video, from brief to final cut. Has an id, a status and a folder.
- **Storyboard**: the ordered list of 3 to 12 scenes with narration, kind and length. Versioned.
- **Scene**: one segment. Kind is `record` (real recording), `faux` (staged product screen, shown as "Staged") or `card` (short title or closing card). Status is `pending`, `building`, `ready`, `accepted` or `failed`.
- **Crew**: the set of AI roles: director (storyboard), capture, voiceover, scene-builder. Orchestrated by the extension.
- **Gate**: an action only the user can perform, never the AI.
- **Picked model**: the model selected in the Chat view model picker.
- **Job folder**: `<data folder>/jobs/<job id>/`. Data folder defaults to `.director-cut/` in the project.
- **Extension**: this VS Code extension.

## Scope

In scope: everything below. Out of scope (v1): Remote, WSL, Codespaces and SSH workspaces; Marketplace publishing (last step, decided later); multi-user editing of one job; video import or timeline editing; music generation; languages other than English UI.

Platform: Windows first. macOS and Linux must not be blocked by design but are not tested in v1.
Minimum VS Code: 1.104 (spike run on 1.151).

---

## Requirement 1: Install, activate and check setup

**User story:** As a developer, I want the extension to tell me what is missing and fix it, so that I can make my first video without reading docs.

1. WHEN the extension is first installed, THE Extension SHALL open a Walkthrough listing the setup checks.
2. THE Extension SHALL check: Node.js 18 or newer (required), Remotion packages and browser (required), Playwright Chromium (needed for `record` scenes), ffmpeg and ffprobe (optional), a voice provider (optional), and a usable model (required).
3. WHEN the command `Director's Cut: Check Setup` runs, THE Extension SHALL show each check as pass, warning or fail with the exact fix command or an Install button.
4. THE Extension SHALL install Remotion packages, Remotion's browser, Playwright Chromium and, on request, Piper into the project at `<folder>/runtime/` on first need, with a cancellable progress notification. It SHALL point the npm cache there too, SHALL NOT write to any global location, and SHALL NOT bundle them in the VSIX. The `runtime.folder` setting SHALL allow another location. `Remove Runtime` SHALL delete it.
5. IF a required tool is missing, THEN THE Extension SHALL block starting a build and explain why. Missing optional tools SHALL only disable the feature that needs them (no voice: captions only; no ffmpeg: no clip conversion).
6. THE Extension SHALL activate only on its commands, its views, the `@director` participant, or opening a `director-cut.yaml`, not on VS Code startup.

## Requirement 2: Project configuration and folder

**User story:** As a developer, I want the demo settings to live in my project and be shareable, so that colleagues get the same setup.

1. THE Extension SHALL read `director-cut.yaml` at the workspace root. The command `Director's Cut: Create Config` SHALL write one with defaults and comments.
2. THE Extension SHALL provide a JSON schema so the YAML gets validation, completion and hover help in the editor.
3. The config SHALL support: `folder` (default `.director-cut`), `defaults` (length, look, audience, tone), `brand` (name, color, logo), `run` (mode `task`, `launch` or `url`, task or launch name, url, readiness url), `auth` (enabled, site, storage path), `voice`, `runtime` (folder, downloadFfmpeg), `output.copyFinalTo`, and `git` (what to keep and ignore).
4. WHEN the config is missing, THE Extension SHALL work with built-in defaults and use `.director-cut/`.
5. WHEN the config is invalid, THE Extension SHALL show the errors in the Problems panel with line numbers and SHALL NOT start a build until fixed.
6. WHEN the data folder is first created, THE Extension SHALL create `<folder>/.gitignore` that ignores generated media, `runtime/`, `auth/` and temporary files, and keeps the config, `storyboard.json` files and `state.json` unless `git` settings say otherwise.
7. User-level settings (`directorsCut.*` in VS Code settings) SHALL hold only tool paths and per-role model choices, never project data or secrets.
8. WHEN the workspace has several folders, THE Extension SHALL ask which folder to use, and remember it per window.

## Requirement 3: Create a job

**User story:** As a developer, I want to start a video from where I already am, so that I do not retype context.

1. THE Extension SHALL offer these entry points: Command Palette `New Video`, `New Video from This Project`, `New Video from Git Range...`; Explorer folder context menu `Make Demo of This Folder`; Source Control view `Make Demo of This Branch`; Chat `@director /new <text>`.
2. THE New Video form SHALL ask for: what the video should show (required), source (workspace, git range, URL, other folder), look (`auto` real product first, `real`, `staged`, `explainer`), length (15 to 600 seconds, default from config, else 60), audience, tone, brand name and color, logo, voice and music (optional fields under More options).
3. WHEN source is a git range, THE Extension SHALL read the changed files and commit messages and give them to the director as context.
4. IF the brief has neither a subject nor a source, THEN THE Extension SHALL ask up to three short questions before continuing.
5. WHEN look is `real` and no run mode or URL is available, THE Extension SHALL ask for one, or for permission to switch to `staged`.
6. THE Extension SHALL create a unique job id from the title, create the job folder and show the job in the Jobs tree.

## Requirement 4: Understand the source

**User story:** As a developer, I want the crew to learn my project safely, so that the storyboard matches what I built.

1. WHEN a job starts, THE Extension SHALL run `analyze_project` on a local folder (framework, routes, README, scripts, changed files) and SHALL run `explore_url` on a URL.
2. THE Extension SHALL redact secrets (tokens, keys, passwords, `.env` values, cookies) from everything sent to a model, written to a job file, or shown in the UI.
3. THE Extension SHALL read only files inside the workspace, and SHALL refuse paths that escape it (symlinks and `..` included).
4. WHEN a URL is not localhost and not the project's own host, THE Extension SHALL show a modal asking the user to allow it, and SHALL NOT open it before the user clicks Allow. This is a Gate.
5. THE Extension SHALL set job status `understanding` while this runs and `storyboard_review` when a storyboard is saved.

## Requirement 5: Run the app to record

**User story:** As a developer, I want recordings of my real app without starting it by hand, or with my own running copy.

1. THE Extension SHALL support three run modes: start through a VS Code Task, start through a launch configuration, or use an already running URL.
2. WHEN started by the Extension, THE Extension SHALL wait for the readiness URL (or the base URL) before recording, with a timeout and a clear error, and SHALL stop the process it started when capture ends, fails or is cancelled.
3. THE Extension SHALL show the started task in the VS Code terminal so the developer can see its output.
4. IF the readiness check times out, THEN THE Extension SHALL offer to switch the affected scenes to `stage`.

## Requirement 6: Login sessions

**User story:** As a developer, I want to sign in once to a site behind a login so the agent can record it.

1. WHEN `auth.enabled` is true and a `record` scene needs the site, THE Extension SHALL check for a saved session.
2. WHEN none exists or it has expired, THE Extension SHALL pause the build and offer `Sign In to Site`.
3. WHEN the user runs `Sign In to Site`, THE Extension SHALL open a visible Chromium window on the login URL. The user types credentials and handles two-factor or CAPTCHA. The user then confirms in VS Code, and THE Extension SHALL save the browser session to `<folder>/auth/`.
4. THE Extension SHALL NOT read, type, log or send passwords. The AI SHALL have no tool that fills a password field.
5. THE saved session SHALL be git-ignored, excluded from model context, masked in logs, and removable with `Forget Session`.
6. WHEN a recording hits a login page despite a session, THE Extension SHALL pause and ask the user to sign in again.

## Requirement 7: Storyboard review and edit

**User story:** As a developer, I want to review and edit the storyboard cheaply before anything expensive is built.

1. WHEN a storyboard is saved, THE Extension SHALL open it in a custom editor for `storyboard.json` showing, per scene: title, kind, length, narration.
2. THE editor SHALL allow edit, add, remove and reorder, and SHALL keep the scene count between 3 and 12.
3. THE editor SHALL show total length and an estimate of model calls and recordings.
4. THE editor SHALL support undo, redo and the dirty marker like any file, and an `Open as JSON` toggle.
5. WHEN the user edits a scene or asks the AI to, THE Extension SHALL validate the result and reject an invalid storyboard with specific messages.
6. THE Extension SHALL keep roadmap or vision scenes clearly labelled as such, and the director prompt SHALL NOT present an unbuilt feature as shipped.
7. THE Extension SHALL let the user edit the storyboard at any step except while the final cut renders.

## Requirement 8: Storyboard history and AI edits

1. EVERY saved storyboard SHALL create a numbered version recording who made it (user or crew), when, and a short change summary.
2. THE Jobs tree SHALL show History, and picking two versions SHALL open the native diff editor.
3. THE user SHALL be able to go back to any older version, which creates a new version.
4. WHEN the user uses Ask AI (whole storyboard or one scene), THE Extension SHALL queue an `ai` request. WHEN the crew changes the storyboard, THE Extension SHALL show a Keep or Undo card with a diff. Undo SHALL restore the previous version.
5. WHEN the storyboard changes through chat, THE open editor SHALL update without the user leaving and returning.
6. THE editor SHALL show a Refresh button and SHALL warn before replacing unsaved edits. THE editor SHALL NOT poll.

## Requirement 9: Confirm and start building

1. THE user SHALL confirm the storyboard with the `Confirm storyboard` button or command. This is a Gate.
2. WHEN confirmed, THE job status SHALL become `building`, and THE Extension SHALL start building at once. There SHALL always be a visible `Start building` action when status is `building` and nothing is running.
3. WHEN the user changes the storyboard after confirming, THE Extension SHALL rebuild only the scenes whose content changed and keep the rest.

## Requirement 10: Build scenes

**User story:** As a developer, I want each scene built for me, one at a time, in a fixed order.

1. THE orchestrator SHALL be code, not an AI. For each pending scene, in storyboard order: capture (only `record`), voiceover, scene code, then check. It SHALL move on only when the scene is `ready` or `failed`.
2. WHEN a recording is needed, THE Extension SHALL record with Playwright per Requirements 5 and 6 and save a clip, a still and an events file.
3. WHEN voice is enabled, THE Extension SHALL write narration, synthesize audio and produce caption cues. WHEN no voice provider works, THE Extension SHALL produce captions only and say so.
4. THE scene-builder SHALL write `Scene.tsx` with the Director's Cut kit, and THE Extension SHALL type-check it and feed errors back to the model for a bounded number of retries (default 3) before marking the scene `failed` with the error.
5. THE Extension SHALL prefer real recording, then staged screens that copy the real product layout, and use `card` only for short opening or closing scenes. It SHALL NOT make one text card per feature.
6. THE user SHALL be able to pause after the current scene and resume. Feedback given during a build SHALL wait for the current scene.
7. THE user SHALL be able to cancel. Cancel SHALL stop model calls, child processes and any started app within 5 seconds.
8. A failed scene SHALL stay failed until the user asks for a rebuild.
9. THE Extension SHALL show per-scene progress in the Jobs tree and job panel, and announce changes through a live region.

## Requirement 11: Review a scene

1. WHEN a scene is `ready`, THE job panel SHALL play it (video or still, with captions and audio) in the webview.
2. THE user SHALL be able to Accept (Gate), Give feedback, Rebuild, choose an older version, and edit the narration.
3. WHEN feedback is sent, THE Extension SHALL rebuild only that scene and keep the old version.
4. WHEN narration is edited, THE Extension SHALL redo voice and captions and rebuild that scene only.
5. `Open Scene.tsx` SHALL open the file in a normal editor, and type errors SHALL appear in the Problems panel.
6. THE user SHALL be able to compare two versions of a scene in the diff editor.

## Requirement 12: Final cut

1. THE `Make final cut` action SHALL be enabled only when every scene is `accepted`. It is a Gate.
2. THE Extension SHALL render `final.mp4` with subtitles through Remotion and show real progress in a cancellable notification and in the panel.
3. WHEN rendering succeeds, THE Extension SHALL write `final.mp4`, `subtitles.srt`, `subtitles.vtt`, `script.md` and `storyboard.json` to `out/`, and offer Open Video, Reveal in Explorer and Copy to the configured `output.copyFinalTo`.
4. WHEN rendering fails or is cancelled, THE job SHALL return to `scenes_review` with the error shown.
5. THE storyboard SHALL be locked only during rendering.

## Requirement 13: Non-linear navigation

1. THE step bar SHALL show Brief, Storyboard, Scenes, Final cut. Every step already reached SHALL be a button that opens it for viewing and editing.
2. WHEN the brief is edited after the storyboard exists, THE Extension SHALL send the change to the crew and the crew SHALL update the storyboard as a new version.
3. THE job panel SHALL restore the last open step when reopened.

## Requirement 14: Actions only the user can take (Gates)

1. THE following SHALL be possible only through UI commands, never through an AI tool: allow a third-party URL, confirm the storyboard, accept a scene, pause, resume, cancel, make the final cut, sign in, forget session.
2. THE tool list given to any model SHALL NOT contain these actions, and the job store SHALL reject them unless the caller is the UI layer.
3. THE crew SHALL NOT tell the user a gate is done when it is not.
4. THE same rules SHALL apply to tools exposed to VS Code agent mode.

## Requirement 15: Chat and sessions

**User story:** As a developer, I want to talk to the crew in the Chat view I already use, with one conversation per video.

1. THE Extension SHALL register the chat participant `@director` with slash commands `/new`, `/edit`, `/feedback`, `/status`, `/help`.
2. THE participant SHALL act on the job selected in the Jobs tree, or the only active job, or ask which job.
3. THE job panel SHALL have a Chat tab showing the same thread for that job.
4. EACH job SHALL have one persistent thread stored in `chat.jsonl` in the job folder. The thread SHALL reload after VS Code restarts.
5. EACH crew role run SHALL be recorded (role, scene, start, end, model, result) and shown in the thread as a collapsible row, like a tool call.
6. WHEN the user types in either chat, THE crew SHALL answer from the job's current state (a status snapshot is rebuilt each turn), not from hidden memory.
7. THE chat SHALL stream replies and allow cancel.
8. IF Copilot Chat is not installed or the Chat view is not available, THEN THE job panel Chat tab SHALL still work with any usable model.

## Requirement 16: Models

**User story:** As a developer, I want to use Copilot models at work and any external-provider model personally, with no Copilot-only code.

1. THE Extension SHALL use the picked model in `@director`, and for panel actions the last model used by `@director`, else a Quick Pick listing every model returned by `vscode.lm.selectChatModels()`.
2. THE Extension SHALL NOT filter by vendor or match on a vendor or model id.
3. BEFORE a build, THE Extension SHALL check the model advertises tool calling and, if not, say so and offer another model.
4. EVERY follow-up message that carries a tool result SHALL also carry a short text part.
5. Instructions SHALL be sent as the first user message, since the API has no system role.
6. THE user SHALL be able to set a different model per role (director, scene code, narration) in settings, defaulting to the picked model.
7. THE Extension SHALL show readable messages for consent required, quota exceeded, provider error, policy-disabled and cancelled, and SHALL retry transient errors with backoff up to a limit.
8. THE Extension SHALL show the model name in the status bar and per crew run.
9. THE Extension SHALL keep the number of model calls per scene bounded, and the estimate in Requirement 7.3 SHALL use it.
10. THE Extension SHALL fit prompts to the model's `maxInputTokens`, trimming old chat and large files first.

## Requirement 17: Voice

1. THE Extension SHALL support Piper (local), OpenAI TTS, ElevenLabs, and captions only.
2. Cloud keys SHALL be stored in VS Code SecretStorage, never in the project or settings.
3. THE user SHALL be able to preview a voice before a build.
4. WHEN a cloud voice fails, THE Extension SHALL offer to fall back to Piper or captions only for that scene.

## Requirement 18: Native VS Code experience

1. THE Extension SHALL add an Activity Bar container with a Jobs tree: job, then Storyboard, Scenes (with scene children), Output, History. Status SHALL use ThemeIcons and badges.
2. THE Jobs tree SHALL have a welcome view with a New Video button when empty, and context menus for Pause, Resume, Cancel, Reveal in Explorer, Delete Job.
3. THE job panel SHALL be an editor-tab webview using only `--vscode-*` colors and codicons, working in light, dark and high-contrast themes.
4. EVERY action SHALL exist as a command with the prefix `directorsCut.` and appear in the Command Palette with a sensible `when` condition.
5. THE Extension SHALL use the Output channel `Director's Cut` for logs, the status bar for current job state, and notifications only for things needing attention.
6. THE webviews SHALL be keyboard operable, have visible focus, labelled controls and an `aria-live` region for progress.
7. THE Extension SHALL follow Workspace Trust: in an untrusted workspace it SHALL NOT run tasks, analyze scripts or start apps, and SHALL say why.
8. Deleting a job SHALL ask for confirmation and move the folder to the system trash.

## Requirement 19: Persistence and recovery

1. THE Extension SHALL write `state.json` and storyboard files atomically (write temp, then rename).
2. THE job folder layout SHALL match Kiro Crew's (`state.json`, `storyboard.json`, `storyboard.versions/<n>.json`, `scenes/<id>/v<n>/`, `out/`) plus `chat.jsonl` and `agent-runs.jsonl`, so a job can be copied between the two apps.
3. ON activation, any job left in `understanding`, `building` or `rendering` SHALL show as `interrupted` with a Resume action. Resume SHALL continue from the first unfinished scene.
4. A scene whose build was interrupted SHALL be rebuilt from its last good version, never left half written.
5. THE Extension SHALL tolerate the job folder being edited outside the extension, reload on change, and report invalid files without crashing.

## Requirement 20: Security and privacy

1. SECRETS SHALL be redacted from model prompts, job files, logs, scene code and narration. Detected secrets in scene code SHALL fail the scene.
2. Model prompts SHALL include only files the analyzer selects, capped in size, and the user SHALL be able to see what was sent (a log of each run's context file list).
3. THE Extension SHALL NOT send project content to any service other than the model provider and voice provider the user selected.
4. Generated `Scene.tsx` SHALL run only inside the Remotion build, not in the extension host.
5. Child processes SHALL be started with argument arrays, never through shell strings built from user text.
6. THE webviews SHALL use a strict Content Security Policy, local resource roots limited to the job folder and extension files, and no remote scripts.
7. THE auth session SHALL be treated as a secret (Requirement 6.5).

## Requirement 21: Performance and resource use

1. THE extension host SHALL stay responsive: rendering, recording, ffmpeg, TTS and type-checking run in child processes.
2. Opening the Jobs tree for a project with 50 jobs SHALL take under 1 second, loading scene detail lazily.
3. THE panel SHALL poll nothing. State changes SHALL arrive by events, with a manual Refresh where needed.
4. THE Extension SHALL run at most one render and one recording at a time per window, and queue the rest.
5. WHEN idle, THE Extension SHALL hold no child processes.

## Requirement 22: Testing and quality

1. THE core logic (store, state machine, storyboard ops, safety, subtitles, orchestrator) SHALL have no `vscode` import and be unit tested, using the behaviour of Kiro Crew's `tests/*.py` as the reference cases.
2. THE orchestrator SHALL be tested with a scripted fake model, with no network.
3. THE gates in Requirement 14 SHALL each have a test proving the AI cannot perform them.
4. THE extension SHALL have integration tests (commands, tree, config validation) in a VS Code test host.
5. THE webview SHALL have render tests and a screenshot check in light and dark themes.
6. ONE end-to-end test SHALL render the sample storyboard to a real `final.mp4`.
7. THE project SHALL have a lint and type-check step that passes before every commit.

## Requirement 23: Sharing

1. THE Extension SHALL package as a VSIX with no network access needed at install.
2. A colleague SHALL be able to install the VSIX, open the shared repo, and get the same config through `director-cut.yaml`, with setup checks guiding any missing tool.
3. Marketplace publishing is out of scope for v1 and SHALL be decided after real use.

---

## Open points for you

1. Default length: Kiro Crew defaults to 60 seconds, the mockup shows 90. This spec says: from config, else 60.
2. Delete Job: moves to trash (Requirement 18.8). Say if you want permanent delete instead.
3. Should `.director-cut/` jobs be committed? This spec keeps config, storyboards and state in Git and ignores media. Say if you want everything ignored instead.
4. Minimum VS Code 1.104 is a safe floor from the API pages I read. The spike ran on 1.151. Say if you need an older floor.
