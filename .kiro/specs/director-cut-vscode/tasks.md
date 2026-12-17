# Tasks: Director's Cut for VS Code

Status: DRAFT for approval. Phase 3 of 3. Requirements and design are approved.
Refs: `R<n>` = requirements.md, `D<n.n>` = design.md section.

## How we work

- One task = one commit. Message: `feat|test|chore|docs(<area>): <task id> <title>`.
- Test first for `core` and `agent` tasks: write the failing test, then the code.
- Every task ends with `npm run check` green (types, lint with layer rules, unit tests). Tasks that touch the extension host also pass `npm run test:int` where stated.
- A task is done only when its "Done when" line is true. I run it and show the output.
- Tasks marked **CHECKPOINT** stop for you to try the build in VS Code and tell me what you see. I do not start the next milestone before that.
- New dependency or scope change: I stop and ask.
- Reuse from Kiro Crew means copy, then remove Kiro Crew names.

Reference path for copy-from: `C:\Users\PakWai\Documents\JsWorkspace\director-cut` (called KC below).

---

## M0. Scaffold

- [x] **T0.1 Project skeleton.** `package.json`, `tsconfig.json` (strict), `.gitignore`, `.vscode/launch.json` (Extension Host), `.vscode/tasks.json`, MIT licence, README stub. Folders per D3.
  Done when: `npm install` and `npm run build` succeed. (R22.7)
- [x] **T0.2 Build tooling.** `esbuild.mjs` for extension (CJS, `vscode` external) and webview (ESM). Scripts: `build`, `watch`, `check`, `test`, `test:int`, `package`.
  Done when: `dist/extension.js` is produced. (D3)
- [x] **T0.3 Lint and layer rules.** ESLint with import-boundary rule: `core` imports nothing above; `agent` imports `core`; `app` imports `core`, `agent`, `infra`; `ui` imports `app`; only `agent/vsCodeModelClient.ts` and `ui/*` may import `vscode`.
  Done when: a deliberate bad import in a scratch file fails lint, then is removed. (D2, R22.1)
- [x] **T0.4 Test harness.** Vitest config, a temp-dir helper, a fake clock, one sample test. `@vscode/test-electron` runner with one smoke test that activates the extension.
  Done when: `npm test` and `npm run test:int` pass. (R22)
- [x] **T0.5 Empty extension activates.** `extension.ts` registers `directorsCut.showLog` and the `Director's Cut` log channel. Activation events per D10.1. `capabilities.untrustedWorkspaces: limited`.
  Done when: F5 shows the command and the log line. (R1.6, R18.5)

## M1. Core (no `vscode` import)

- [ ] **T1.1 Paths.** `resolveInside(root, rel)` rejecting `..`, absolute paths and symlink escapes; job path helpers.
  Tests: traversal cases, symlink escape, Windows drive letters. (R4.3, R20)
- [ ] **T1.2 Ids and clock.** Job id from title (unique, safe chars, max length), scene ids, injectable clock.
  Tests: collisions, unicode, long titles. (R3.6)
- [ ] **T1.3 Schemas.** Types and validators for `Brief`, `Scene`, `Storyboard`, `JobState`, `Request`, `RunSpec`, `VoiceSpec`; limits (3 to 12 scenes, 15 to 600 s); `SchemaError` with a field path. Port the cases of KC `tests/test_schemas_v2.py` and use KC `samples/*.json` as fixtures.
  Done when: KC sample storyboard and brief validate; bad inputs give the expected paths. (D4, R7.5)
- [ ] **T1.4 Redactor.** Patterns for AWS, GitHub, `sk-` keys, JWT, bearer headers, `password=`, private keys; `.env` value harvesting; deep object redaction. Port KC `safety.py` and `test_safety.py` cases, add a corpus file.
  Done when: corpus passes with zero leaks and no over-masking of normal text. (R4.2, R20.1)
- [ ] **T1.5 Status machine.** Transition table from D4.1 with actors. `can(from,to,actor)`.
  Tests: every ui-only row rejects `agent` and `orchestrator`; every allowed row accepts its actor; unknown transitions rejected. (R14.1, R14.2, R22.3)
- [ ] **T1.6 Atomic file writer.** `writeAtomic` with temp, fsync, rename and Windows retry.
  Tests: crash simulation leaves old file intact. (R19.1)
- [ ] **T1.7 JobStore: create, read, state.** Job folder layout from D5, per-job mutex, `transition()` using the status machine, `owner` lock and stale detection.
  Tests: concurrent updates serialize; stale owner detected as interrupted. Port KC `test_jobs.py` cases. (R19.1, R19.3)
- [ ] **T1.8 JobStore: storyboard versions.** `saveStoryboard(sb, by, summary)` allocates the next version, newest equals `storyboard.json`; `restore(version)` creates a new version; list history with diffs by scene.
  Tests: ordering, restore, scene-level change detection by content hash. (R8.1, R8.3, R9.3)
- [ ] **T1.9 JobStore: scene versions.** Build into a temp folder, rename on success, immutable once ready, `acceptedVersion`.
  Tests: interrupted build leaves previous version intact. (R19.4, R11.3)
- [ ] **T1.10 Request queue.** `ai|feedback|rebuild|narration` queue persisted in `state.json`, ordered, deduplicated by id.
  Tests: order, persistence across reload. (D6)
- [ ] **T1.11 Storyboard ops.** `validate`, length summary, cost estimate (calls and recordings), scene edit helpers (add, remove, reorder, update). Port KC `storyboard_ops.py` and its tests.
  Done when: ported cases pass. (R7.2, R7.3, R7.5)
- [ ] **T1.12 Subtitles and cues.** SRT, VTT and `script.md` from cues. Port KC `subtitles.py` and `test_subtitles.py`.
  Done when: ported cases pass, output byte-compatible on KC fixtures. (R12.3)
- [ ] **T1.13 URL safety.** Classify a URL as local, own-host or third-party. Port the KC `_is_local` logic and tests.
  Done when: localhost, 127.x, `::1`, `.local`, private ranges and lookalike hosts are classified correctly. (R4.4)
- [ ] **T1.14 Config.** Parse `director-cut.yaml` (`yaml` package) into typed config with defaults; validation with line and column from the YAML AST; generate `director-cut.schema.json` from the types in a build script and test they agree.
  Tests: valid, missing, invalid, unknown key warnings. (R2.1 to R2.5, D10.5)
- [ ] **T1.15 `.gitignore` writer.** Generate `<folder>/.gitignore` from config `git` settings; never overwrite user edits outside a marked block.
  Tests: first write, re-write idempotent. (R2.6)
- [ ] **T1.16 Core integration test.** Create job, save storyboard, confirm (ui), simulate scene statuses, reach `scenes_review`, reload store from disk.
  Done when: passes. Checks the Kiro Crew folder layout against KC `jobs.py` expectations. (R19.2)

## M2. Extension shell

- [ ] **T2.1 EventBus and JobService.** Typed events; `JobService` facade with `actor` parameter; gate methods reject non-ui actors.
  Tests: unit, with an in-memory store. (R14, D2)
- [ ] **T2.2 Config loader in the host.** Find workspace folder (ask if several, remember per window), load config, watch for changes, publish diagnostics to the Problems panel. Command `Create Config`.
  Done when: bad YAML shows errors at the right line in F5. (R2.4, R2.5, R2.8)
- [ ] **T2.3 Workspace Trust gate.** Central `requireTrust(feature)` used by later features; message explains why.
  Tests: integration with untrusted flag stub. (R18.7)
- [ ] **T2.4 Jobs tree.** Provider with job, step, scene, version nodes, ThemeIcons, welcome view, context menus (stubs call `JobService`). Lazy children.
  Done when: jobs created in a fixture folder show with statuses. (R18.1, R18.2, R21.2)
- [ ] **T2.5 Status bar and log.** Job state item, model item (placeholder), redacted `LogOutputChannel`.
  Tests: log redaction test. (R16.8, R18.5)
- [ ] **T2.6 Delete job and reveal.** Move to trash with a modal confirm; reveal in Explorer.
  Done when: tested in the test host with a temp folder. (R18.8)
- [ ] **T2.7 Interrupted detection in UI.** On activation scan jobs, mark stale ones interrupted, show Resume action.
  Tests: fixture job with a dead owner. (R19.3)
- [ ] **CHECKPOINT 1.** You open the F5 build: tree, config diagnostics, create and delete a job. You tell me what feels wrong.

## M3. Runtime and setup

- [ ] **T3.1 ProcessRunner.** `spawn` with arg arrays, no shell, JSON-line progress, abort kills the tree on Windows and POSIX, redacted logging.
  Tests: kill-tree on a child that spawns a child; abort within 5 s. (R10.7, R20.5, R21.1)
- [ ] **T3.2 Runtime payload.** Copy `remotion/` from KC (kit, stageshow, render, bundle, ensure-browser, lockfile); remove Kiro Crew names; add `capture.mjs` and `auth.mjs` stubs. Keep `LICENSE` and `NOTICE` for Stageshow.
  Done when: the files are in the repo and `tsc` type check of the kit passes in a manual install. (R23)
- [ ] **T3.3 RuntimeInstaller.** Install into `<folder>/runtime` per D2.1: `npm ci` with project-local cache, Remotion browser, Playwright and Chromium with `PLAYWRIGHT_BROWSERS_PATH`, marker `runtime.json`, lockfile hash re-install, cancellable progress. Blocked when untrusted.
  Done when: on your machine a clean install finishes and `check()` reports green; nothing appears in global npm cache or `%LOCALAPPDATA%`. (R1.4)
- [ ] **T3.4 Setup check.** Node, runtime, Playwright, ffmpeg, voice, model, path length warning; port KC `setup_check.py` report shape and tests.
  Done when: the report matches D2.1 rules and gives exact fix actions. (R1.2, R1.3, R1.5)
- [ ] **T3.5 Walkthrough and Check Setup command.** Walkthrough steps, a results view with Install and Copy command buttons, `Remove Runtime`, offer to add runtime folder to watcher and search excludes (asks first).
  Done when: fresh clone flow works end to end. (R1.1, R1.3, D2.1)

## M4. Panel foundation and brief

- [ ] **T4.1 Webview build and host.** React app scaffold, `@vscode-elements/elements`, codicons, theme variables only, CSP with nonce, `localResourceRoots`, panel host with per-job panels and restore.
  Done when: a panel opens, shows themed text in light, dark and high contrast. (R18.3, D10.3)
- [ ] **T4.2 Protocol and validation.** Shared message types, zod validation on the host, rejection of unknown ids or steps.
  Tests: invalid message table. (D10.3)
- [ ] **T4.3 Step bar and state push.** Step bar with reached-steps rule, state snapshot on events, restore last step, `aria-live` region.
  Tests: render tests for step states. (R13.1, R13.3, R18.6)
- [ ] **T4.4 Brief view and New Video.** Form per R3.2, validation, Quick Pick fast path, `New Video from This Project`, folder and SCM menu entries, git range reader (changed files, commit messages).
  Tests: brief validation; git range against a temp repo. (R3.1 to R3.6)
- [ ] **T4.5 Edit brief later.** Save brief on an existing job, queue an update request, status back to `understanding`.
  Tests: transitions and queue content. (R13.2)

## M5. Agent runtime

- [ ] **T5.1 ModelClient interface and FakeModelClient.** Scripted streams of text and tool calls, error injection.
  Done when: used by the next tests. (D7.1)
- [ ] **T5.2 VsCodeModelClient.** Adapter over `selectChatModels` and `sendRequest`, mapping parts and errors to `ModelError` kinds, retry with backoff on provider errors only, cancellation token.
  Done when: the spike test (`spike/model-spike`) logic runs through this adapter against your Copilot Auto, gateway and NIM models. (R16.2, R16.4, R16.5, R16.7)
- [ ] **T5.3 ModelPicker.** `request.model`, remembered model, Quick Pick fallback, tool-calling check, per-role overrides, status bar model item.
  Tests: selection order; fallback when override missing. (R16.1, R16.3, R16.6, R16.8)
- [ ] **T5.4 ContextBuilder.** Role prompt as first user message, snapshot, token budget trimming with priority order, context file list recorded.
  Tests: trimming order; never trims prompt or task. (R16.10, R20.2)
- [ ] **T5.5 ToolRegistry.** Registration with role allow-lists, schema validation, status gate checks, actor checks.
  Tests: a role cannot call a tool outside its list; no gate action is registered. (R14.2, R22.3)
- [ ] **T5.6 AgentRunner.** Loop per D7.2 with max steps, tool results always with a text part, run log append, events for thread rows.
  Tests with the fake client: multi-step loop, step limit, cancellation, text-part rule. (R16.4, R15.5)
- [ ] **T5.7 Prompts and skills.** Copy KC agent prompts and the five skills; delete the `producer`; add the `chat` role prompt; strip Kiro Crew names.
  Done when: no `kirocrew` or `Kiro Crew` string remains (grep check in `check`). (D7.3)
- [ ] **T5.8 Tools: read and analyze.** `get_job`, `read_file`, `list_files` (confined, capped, redacted), `analyze_project` (port KC `analyze_project.py` with git range input), `list_artifacts`.
  Tests: port KC `test_analyze_project.py`; confinement tests. (R4.1, R4.3)
- [ ] **T5.9 Tools: URL.** `explore_url` (port `explore_url.py`) and `request_confirmation` that raises the modal request; URL not opened before Allow.
  Tests: gate honoured; local URLs pass. (R4.4)
- [ ] **T5.10 Tools: storyboard.** `save_storyboard`, `edit_storyboard`, `queue_edit`; validation errors returned to the model as readable text.
  Tests: invalid storyboard rejected with path. (R7.5)
- [ ] **T5.11 Director run.** `createJob` flow: analyze, run `director`, save storyboard, status `storyboard_review`; failures leave a clear error.
  Done when: with the fake client the job reaches review; **then** manual run with your real model. (R4.1, R4.5)
- [ ] **CHECKPOINT 2.** You make a job from a real project with your Copilot model and then your personal model; we look at the storyboard it produced.

## M6. Storyboard review

- [ ] **T6.1 Storyboard view in the panel.** List with edit, add, remove, reorder, length and estimate, Ask AI box, Refresh button, unsaved-edit prompt, no polling.
  Tests: render and protocol tests. (R7.1 to R7.4, R8.6)
- [ ] **T6.2 Custom editor.** `CustomTextEditorProvider` for `storyboard.json` (`priority: option`), form edits applied as `WorkspaceEdit`, `Open as JSON`, validation diagnostics.
  Done when: undo, redo and dirty marker work in the test host. (R7.4)
- [ ] **T6.3 History and compare.** History tree node, `vscode.diff` between versions, go back to a version.
  Tests: restore creates a new version. (R8.1 to R8.3)
- [ ] **T6.4 Ask AI and Keep or Undo.** Queue `ai` request, director edit, diff card with Keep and Undo; chat-driven changes update the open editor.
  Tests with fake model: undo restores previous version; event updates view. (R8.4, R8.5)
- [ ] **T6.5 Roadmap labelling.** Scene field `roadmap`, UI badge, director prompt rule, test that a roadmap scene is rendered as labelled.
  (R7.6)
- [ ] **T6.6 Confirm gate.** `Confirm storyboard` command and button (ui only), moves to `building`, starts orchestrator (stub until M7), `Start building` action visible when building and nothing is running.
  Tests: agent actor rejected; start action visibility rule. (R9.1, R9.2, R14)

## M7. Build scenes

- [ ] **T7.1 Orchestrator skeleton.** Run loop, owner lock, request handling order, pause, resume, cancel with AbortController, resume from first unfinished scene.
  Tests with fakes: order, pause after scene, cancel under 5 s, crash then resume, feedback waits for the current scene. (R10.1, R10.6 to R10.8, R19.3)
- [ ] **T7.2 Semaphores and progress.** One render and one recording at a time; progress events to tree, panel and live region.
  Tests: queueing. (R10.9, R21.4)
- [ ] **T7.3 Voice providers.** `VoiceProvider` interface, `NoVoice`, `PiperProvider` (install into runtime on request), cue generation; port KC `voiceover.py` and `test_voiceover.py`.
  Done when: Piper makes a wav and cues on your machine. (R10.3, R17.1)
- [ ] **T7.4 Cloud voices.** OpenAI TTS and ElevenLabs via SecretStorage, `Set API Key` commands, fallback prompt to Piper or captions only, voice preview.
  Tests: mocked HTTP. (R17.2 to R17.4)
- [ ] **T7.5 Tool: synthesize_scene and role voiceover.** Narration writing run, audio, cues, scene files.
  Tests with fake model. (R10.3)
- [ ] **T7.6 AppRunner.** Task, launch and url modes, readiness wait, stop only what we started, terminal visible, switch-to-faux offer on timeout.
  Tests with a tiny HTTP server; trust gate. (R5)
- [ ] **T7.7 Capture script.** `capture.mjs` with Playwright, steps `goto|click|type|scroll|wait`, masks, auth state, exit code 42 on login page, refuses password typing; port KC `capture_record.py` behaviour and tests.
  Done when: records a clip and still of a local fixture site. (R10.2, R6.4, R6.6)
- [ ] **T7.8 AuthSession.** `auth.mjs` headed Chromium, stdin `save` command, `Sign In to Site` and `Forget Session` commands, state file git-ignored, never read by the host.
  Done when: you sign in to a local fixture login and a capture reuses the session. (R6.1 to R6.5)
- [ ] **T7.9 Tool: capture_scene and role capture.** Wire capture with pause-on-login behaviour.
  Tests with fake processes: exit 42 pauses the job. (R6.2, R6.6)
- [ ] **T7.10 Type check and diagnostics.** `tsc` child against scene folder, parsed to diagnostics, Problems panel entries, retry feedback loop to the model (max 3).
  Tests: parser; retry loop with fake model. (R10.4, R11.5)
- [ ] **T7.11 Tools: write_scene and role scene-builder.** Secret and network scan of generated code, refuse ready scene unless reset, bundle, still render.
  Tests: scan cases; forbidden API fails the scene. Port KC `scene_build.py` behaviour. (R10.4, R10.5, R20.1, R20.4)
- [ ] **T7.12 Scene preview render.** Low-quality preview mp4 for faux and card scenes via Remotion; recorded scenes use the clip.
  Done when: a preview plays in the panel. (R11.1)
- [ ] **T7.13 Scenes view.** Player with captions, version dropdown, Accept (ui gate), feedback, rebuild, narration edit, Open `Scene.tsx`, compare versions in diff editor.
  Tests: render and protocol; gates. (R11.1 to R11.6)
- [ ] **T7.14 Request handling.** `feedback`, `rebuild`, `narration` flows end to end with the fake client.
  Tests: only the named scene changes; old version kept. (R11.3, R11.4, R9.3)
- [ ] **T7.15 Failure paths.** Failed scene state and Rebuild, model error pause, app-not-ready offer, child crash tail.
  Tests: each row of the error table in D12. (D12)
- [ ] **CHECKPOINT 3.** You run a real job with a real recording and a staged scene using your Copilot model, then your personal model.

## M8. Final cut and navigation

- [ ] **T8.1 Final render.** `render.mjs` with progress lines and abort; port KC `final_cut.py` and `remotion_run.py` behaviour and `test_final_cut.py`.
  Done when: renders a sample storyboard to `final.mp4`. (R12.2)
- [ ] **T8.2 Final cut view.** Enabled only when all accepted (ui gate), cancellable progress notification, outputs list, open, reveal, copy to `output.copyFinalTo`, failure returns to `scenes_review`, storyboard locked while rendering.
  Tests: gate, lock, failure path. (R12)
- [ ] **T8.3 Non-linear navigation.** Reopen any reached step, unconfirm to edit storyboard, scene rebuild after storyboard edit keeps unchanged scenes.
  Tests: transitions and scene diffing. (R13, R9.3)
- [ ] **T8.4 Pause, resume, cancel everywhere.** Commands, tree menu, panel buttons, status bar.
  Tests: all call sites go through `JobService` with `ui` actor. (R10.6, R10.7, R14)
- [ ] **CHECKPOINT 4.** You make a complete video from your own project, start to `final.mp4`.

## M9. Chat

- [ ] **T9.1 ChatThread.** `chat.jsonl` writer and reader, run rows, snapshot builder for each turn.
  Tests: reload, snapshot content. (R15.4 to R15.6)
- [ ] **T9.2 Chat role and queue_edit.** The `chat` role answers from the snapshot and queues edits.
  Tests with fake model. (R15.6)
- [ ] **T9.3 Panel Chat tab.** Streaming text, run rows, model chip, Stop, works without Copilot Chat.
  Done when: tested in the test host with the fake client. (R15.3, R15.7, R15.8)
- [ ] **T9.4 `@director` participant.** Slash commands, job resolution, `request.model`, buttons that open panel steps (never perform gates), same thread file.
  Done when: replies in the Chat view and the panel show the same thread. (R15.1, R15.2, R16.1)
- [ ] **CHECKPOINT 5.** You use both chats on a real job.

## M10. Hardening and delivery

- [ ] **T10.1 Security pass.** Redaction corpus in CI, scene scan cases, CSP test, message validation fuzz, trust gating test for every feature, `Show what was sent` command.
  Done when: all pass and a manual secret-leak probe finds nothing. (R20)
- [ ] **T10.2 Accessibility and themes.** Keyboard walk-through of all views, focus order, labels, screenshots in light, dark and high contrast stored as test artifacts.
  (R18.3, R18.6)
- [ ] **T10.3 Performance.** 50-job fixture opens the tree in under 1 second; idle shows no child processes; no timers in the panel.
  Tests: timing and process checks. (R21)
- [ ] **T10.4 End-to-end test.** `samples/storyboard.json` renders a real `final.mp4` (skipped when the runtime is absent).
  (R22.6)
- [ ] **T10.5 Recovery drill.** Kill VS Code mid-build, reopen, Resume; kill mid-render; corrupt a state file.
  Done when: each case ends in a sane state. (R19)
- [ ] **T10.6 Docs.** README (install, first run, config reference), `docs/handoffs.md` rewritten for the new design, sharing guide for colleagues, troubleshooting.
  (R23.2)
- [ ] **T10.7 Package.** `vsce package` produces the VSIX; install it into a clean profile and run the first-run walkthrough; list of what is in the VSIX checked for size and secrets.
  Done when: a clean profile can make a video. (R23.1)
- [ ] **CHECKPOINT 6.** You install the VSIX in a clean profile and make a video. Then you decide whether to share with a colleague.

Out of this plan, decided later: Marketplace publishing (R23.3), Remote/WSL support, macOS and Linux testing.

---

## Coverage check

| Requirement | Tasks |
|---|---|
| R1 | T0.5, T3.3 to T3.5 |
| R2 | T1.14, T1.15, T2.2 |
| R3 | T1.2, T4.4 |
| R4 | T1.1, T1.4, T1.13, T5.8, T5.9, T5.11 |
| R5 | T7.6 |
| R6 | T7.7 to T7.9 |
| R7, R8 | T1.8, T1.11, T6.1 to T6.5 |
| R9 | T1.8, T6.6, T7.1 |
| R10 | T7.1 to T7.12 |
| R11 | T7.13, T7.14 |
| R12 | T8.1, T8.2 |
| R13 | T4.5, T8.3 |
| R14 | T1.5, T2.1, T5.5, T6.6, T8.4 |
| R15 | T9.1 to T9.4 |
| R16 | T5.2 to T5.4, T5.6 |
| R17 | T7.3, T7.4 |
| R18 | T2.3 to T2.6, T4.1, T4.3, T10.2 |
| R19 | T1.6, T1.7, T1.9, T2.7, T10.5 |
| R20 | T1.4, T5.8, T7.11, T10.1 |
| R21 | T3.1, T7.2, T10.3 |
| R22 | T0.3, T0.4, every test task, T10.4 |
| R23 | T3.2, T10.6, T10.7 |

## Counts and order of risk

6 checkpoints, 7 milestones with code before the first model call. Highest-risk tasks, to be done early inside their milestone: T3.3 (runtime install on Windows), T5.2 (model adapter), T7.7 (Playwright capture), T7.11 (scene code quality), T8.1 (render).

## Status (2026-12-17 night)

Built and tested: M0 to M10 code paths. 742+ unit tests, 35 integration tests in a real VS Code, 97 browser tests for the webview, the VSIX installs and activates in a clean profile, and one full run in a real VS Code (brief to final.mp4 with a scripted model, real Remotion render, real recording of a fixture app) passes.

Not done:
- End-to-end variants: pause/resume, cancel leaves no processes, kill and resume, feedback on one scene, login wall, third-party URL, untrusted workspace, model without tools, storyboard editor path. See test/e2e/STATUS.md.
- Never tried with a real model (Copilot, gateway, NIM, Bedrock), a real login, real Piper download, or the cloud voices.
- Piper checksums were pinned from one download. Verify before sharing.
- Open review items: see docs/REVIEW.md (S3 items and a few S2 left).
- Marketplace publishing, Remote/WSL, macOS and Linux testing: out of scope.
