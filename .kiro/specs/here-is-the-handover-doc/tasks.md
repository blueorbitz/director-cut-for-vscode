# Tasks: Scene quality for every model

Status: DRAFT for approval. Phase 3 of 3. Requirements (1eb1204) and design (87eb6f5) are approved.
Refs: `R<n>` = requirements.md requirement. `D<n>` in a task = design.md section number (for example D7 = section 7, render and check loop). The requirement decisions D1 to D6 are not used in this file. `S<n>` = spike in design section 15.

## How we work

- Branch `feat/scene-quality`. One task = one commit. Message: `feat|test|chore|docs(scene-quality): <task id> <title>`.
- Test first for `core`, `agent` and `app` tasks: write the failing test, then the code.
- Every task ends with `npm run check` green (types, lint with layer rules, unit tests). Tasks that touch the host also pass `npm run test:int` where stated. The 73 unit and 37 integration test files stay green (R10.5).
- A task is done only when its "Done when" line is true. I run it and show the output.
- No task calls a real model. Tests use fake clients, fixtures and local renders (R10.3).
- **CHECKPOINT** tasks stop for you. I do not start the next milestone before you answer.
- A new dependency beyond `pngjs`, or a scope change: I stop and ask.
- PowerShell edits: UTF-8 without BOM, no chained `Replace` on multi-line text; use the file tools or a small script.

---

## M0. Spikes (design section 15)

- [ ] **T0.1 Spike S1: probe through `onBrowserLog`.** Throwaway script in `spike/probe/` that bundles a fixture scene with a layout effect logging `DCPROBE {json}` of element rects, renders one still in the installed runtime, and prints what `onBrowserLog` returns.
  Done when: the JSON arrives with text rects and font sizes, or the Playwright fallback arrives with the same JSON. Result written to `spike/probe/RESULT.md`. (R6.3, D7)
- [ ] **T0.2 Spike S2: image parts.** Check `vscode.LanguageModelDataPart.image` in the 1.104 typings and the `vscode` API in the integration host. Write a unit test of the mapping with a fake.
  Done when: `RESULT.md` says present or absent, with the typing line. If absent, D8 "images disabled" path is marked as the one to build. (R8.3)
- [ ] **T0.3 Spike S3: tool wait.** Read `src/agent/runner.ts` and add a unit test that holds one tool call for longer than the per-tool timeout.
  Done when: the test shows whether a held call survives. `RESULT.md` records which pause design (wait, or "call again after Resume") T5.5 builds. (R11.8)
- [ ] **T0.4 Spike results review.** Update `design.md` section 15 with the three results (one table row each) and commit with the spike files.
  Done when: committed. If a result changes a later task, that task text is edited in the same commit.

## M1. Prompt diet, layout numbers, task text (R1, R2, R7)

- [ ] **T1.1 Layout numbers in one place.** `src/core/layoutRules.ts` exports the R7 numbers (canvas, safe margin 96, grid 8, window share 0.8 to 0.9, min body 24, min text 22, zoom 1.1 to 1.4, hold 0.6, cursor move 0.5 to 0.9, contrast 4.5). Test: values equal the table in `skills/scene-builder` once T1.3 adds it.
  Done when: unit test passes. (R7.1)
- [ ] **T1.2 Kit API generator diet.** In `scripts/kit-api.mjs`: one line per export, props once, named unions in a `Types:` block, `KIT_API_EXCLUDE` list (`Stage`, `Act`, timer parts; list the real exports first and record the names in the commit message), and `--check`. Regenerate `src/agent/prompts/kit-api.md`.
  Tests: output has no `Act` or `Stage` entry; no `*Props` type appears twice; `--check` fails on a changed file (runtime-gated test). (R1.1 to R1.3)
  Done when: the new file is at most 12 KB and `node scripts/kit-api.mjs --check` exits 0.
- [ ] **T1.3 Skill and gold examples.** Rewrite `skills/scene-builder/SKILL.md` (remove the `Act` contradiction, add the layout rules table, keep under 7 KB). Add `skills/scene-builder/examples/faux.tsx` and `record.tsx` (each under 120 lines). Load them in `src/agent/prompts/index.ts` with the existing raw-text mechanism.
  Tests: both examples type-check with the runtime `tsc` (runtime-gated); a unit test counts lines under 120. (R1.5, R1.6, R7)
  Done when: the tests pass and the skill has no mention of `Act`.
- [ ] **T1.4 Task text builder.** `src/app/sceneTask.ts` `buildSceneTask(input)` per D3, replacing the inline array in `codeStep`. Reads cues from `cues.json`.
  Tests: narration and cue times appear; no cues gives the fallback line; profile summary is cut at 3 KB; feedback and previous-file notes keep today's wording. (R2.1 to R2.3)
  Done when: `codeStep` uses it and existing `sceneBuild` tests pass.
- [ ] **T1.5 Prompt by path.** `rolePromptFor(role, { mode })`: tsx path = skills + kit API + gold TSX; critic prompt slot reserved; spec path text comes in T6.6.
  Tests: tsx prompt is at most 20 KB (measured); roles other than `scene-builder` are byte-identical to before. (R1.4)
  Done when: the size test passes and prints the size.
- [ ] **T1.6 Settings plumbing.** Add to `package.json` and `ctx.options`: `directorsCut.scene.mode`, `directorsCut.scene.planStep`, `directorsCut.critic.enabled`, `directorsCut.critic.maxCallsPerJob`, `directorsCut.model.visionOverride`. Read on every build.
  Tests: defaults; bad values fall back with one warning; a change applies to the next build. (D10, R11.1)
  Done when: the Settings UI shows them (checked with the package.json schema test).

## M2. Lint for free TSX (R5)

- [ ] **T2.1 Export the comment blanker.** Export the comment-blanking pass of `sceneScan.ts` and cover it with a test that `"//"` in a string hides nothing.
  Done when: existing `sceneScan` tests unchanged and green.
- [ ] **T2.2 `sceneLint`.** `src/agent/sceneLint.ts` with the rules of D6. One pass sample and one fail sample per rule in `test/unit/sceneLint.test.ts`. `record` and `card` scenes return no hits.
  Done when: the gold `faux.tsx` has zero hits and each fail sample has exactly its own rule. (R5.1, R5.2, R5.4)
- [ ] **T2.3 Wire lint into `write_scene`.** Order: scan, lint, type check. A lint hit returns `errors (fixesLeft n)` text and uses the shared fix budget. The secret and network checks are untouched.
  Tests: integration with fake ports: a Card-only scene fails with the rule name, a fixed scene passes, budget is shared with type errors. (R5.1, R5.3)
  Done when: tests green.

## M3. App profile (R3)

- [ ] **T3.1 Profile type and redaction.** `src/core/appProfile.ts`: type, validator, `redactProfile(profile, redactor)` that swaps emails, tokens and phone numbers for samples and records `notes`.
  Tests: each pattern is replaced; a clean profile is unchanged; no absolute home path survives in `source.ref`. (R3.4)
- [ ] **T3.2 Folder extractor.** `src/app/profile/folder.ts` with an injected file reader and the caps of D4 (200 files, 200 KB, skip list). Fixture app `test/fixtures/app-profile/` with a Tailwind config, a CSS variables file, Next routes and a `.env` that must not be read.
  Tests: colors resolve through variables; routes and titles found; `.env` and `node_modules` never read; unresolved values are left out. (R3.2, R3.3)
- [ ] **T3.3 URL extractor script and port.** `remotion/profile-url.mjs` (Playwright, one in-page function, up to 4 screenshots), `ProfilePort.fromUrl` in `src/core/ports.ts`, implementation in `src/infra/profile.ts` modelled on `bundleAndStill`. URL passes `classifyUrl` and `trustedRunUrls`; auth state is used as in `captureHook`.
  Tests: fake runner JSON becomes a profile; an untrusted URL is refused before any process starts; Chromium missing gives the named warning; abort stops the process. (R3.1, R3.3, R3.5)
  Done when: the runtime-gated test builds a profile from `test/e2e/fixture-app` and the file validates.
- [ ] **T3.4 `ProfileService` and wiring.** `src/app/profile.ts`: build once per job, cache in `reference/app-profile.json`, call from `SceneBuilder.build` before `codeStep`, for `faux` and `record` jobs. Summary goes to `buildSceneTask`.
  Tests: second build reuses the file; failure gives one warning and the build continues; Stop cancels. (R3.3, R3.5, R3.7)
  Done when: tests green.
- [ ] **T3.5 CHECKPOINT: profile of a real app.** I run the extractor on `test/e2e/fixture-app` and on this repo's webview and show `app-profile.json` and the screenshots. You check that colors and labels look like the real app.
  Stops for you.

## M4. Render and check loop (R6, R7)

- [ ] **T4.1 Probe in the kit.** `Probe` component in `remotion/src/kit/`, mounted by `SceneFrame` only when `props.probe` is true; `data-dc-id` support; `FauxCursor` gets `data-dc-cursor` and `data-dc-click`. Built as T0.1 proved (console log, or the fallback).
  Tests: unit render of a fixture scene gives the expected probe JSON; with `probe` false nothing is logged and no frame output changes. (D7)
- [ ] **T4.2 `check-scene.mjs` and `checkFrames`.** Script renders frames at 25, 50, 90% from the existing bundle (PNG and 0.667-scale JPEG), computes pixel stats with `pngjs` (add to `remotion/package.json`, pinned), returns probes. `ScenePort.checkFrames` and the infra implementation.
  Tests: fake runner result parsing; abort; a missing bundle gives a named error. Runtime-gated: fixture scene returns 3 frames with stats. (R6.1)
  Done when: the runtime-gated test passes and the install script lists `pngjs`.
- [ ] **T4.3 L1 checks.** `src/app/sceneCheck/l1.ts` with the rules of D7. Recorded probe fixtures for good and bad scenes in `test/fixtures/probes/`.
  Tests: each rule has a firing and a clean case; background layers are exempt from the margin rule; `window-size` runs for faux only. (R6.2, R7)
- [ ] **T4.4 L2 text map and report.** `l2.ts` (at most 1.5 KB) and `report.ts` (sort, cut to 8 lines, redact, wrap as data).
  Tests: map fixture snapshot; long findings are cut; secrets in text are redacted. (R6.3, R6.4)
- [ ] **T4.5 Hook integration.** `writeSceneHook`: after a clean type check call `bundleAndStill` once (store `bundleHash`), then `checkFrames`, L1, L2, report; `s.checkRounds` max 2; `finishStep` skips the bundle on a hash match. A throw from checks gives an `ok` plus a "checks did not run" note. Write `checks-<n>.txt` to the build folder.
  Tests (fake ports): findings returned in the result; round 3 returns notes only; checks failing keeps the scene; bundle runs once; abort is rethrown. (R6.4 to R6.7)
- [ ] **T4.6 Real render test, no model.** Runtime-gated test: render the gold `faux.tsx` and a bad fixture; assert L1 is clean for the gold and reports small text and no cursor for the bad one.
  Done when: passes locally. Output shown.

## M5. Critic (R8)

- [ ] **T5.1 Vision.** `ChatModel.imageInput`, `toChatModel` reads `capabilities.imageInput`, `src/agent/vision.ts` `visionOf`.
  Tests: true, false, missing, override true and false, bad override value ignored; no name matching. (R8.8)
- [ ] **T5.2 Critic role and overrides.** Add `critic` to `ROLES`, `ROLE_OVERRIDE_KEYS`, the `package.json` schema, and every role table the compiler flags. `ModelPicker.pick({ role, jobId })` order: job pick, setting, picked or default. A `critic` pick must not be `none` vision.
  Tests: order of precedence; unlisted model falls back with one warning; `none` model refused with the reason text. (R8.1, R8.9, R11.3)
- [ ] **T5.3 Image parts.** `ImagePart` in `Msg`, mapping in `VsCodeModelClient` as T0.2 decided (or the disabled path). Fake client records image parts.
  Tests: mapping unit test; disabled path returns `ModelError('noImages')`; `visionOf` result is `none` at runtime in that case. (R8.3)
- [ ] **T5.4 Critic prompt and parser.** `src/agent/prompts/critic.md` with the checklist and the JSON rule ("keep what works, list only changes, no redesign, at most 5 fixes"). `parseCriticReply(text)`.
  Tests: JSON inside prose; bad types; too many fixes cut to 5; long strings cut to 200; invalid JSON is a failed round. (R8.5)
- [ ] **T5.5 `CriticLoop`.** `src/app/sceneCritic.ts` with the state of D8: per scene rounds, per job calls in `critic-state.json`, stop reasons, gate (pause, resume, stop), `resolveReviewer` table, `critic-<n>.json` log. Pause design follows T0.3.
  Tests (fake clock, fake client): stops at score 8; stops on no gain; stops at 2 rounds; stops at the job limit; Pause blocks the next call and Resume releases it; Stop ends a waiting loop; a call in flight finishes; reload keeps the job counter; critic output is cut, redacted and wrapped as untrusted. (R8.4 to R8.7, R11.8, R11.9)
- [ ] **T5.6 Wire into the build.** After L1 and L2 are clean or spent, run the critic by routing: builder with vision gets the frames attached to its next turn (no call, no count); otherwise a critic call; otherwise the one-time "free checks only" notice. Profile screenshot attached for vision (R3.6).
  Tests (fake ports and client): each row of the routing table; images asserted on the fake; the findings reach the builder in the tool result; `critic.enabled=false` skips it. (R8.2 to R8.4, R10.2)
- [ ] **T5.7 Review on demand.** `reviewScene(jobId, sceneId)`: one round on the latest version, counts against the job limit, writes the log, returns the findings (placed in the feedback box, not sent).
  Tests: counts a call; refuses at the limit with the reason; re-renders frames when files are gone. (R11.10)

## M6. Spec-driven faux scenes (R4, R7)

- [ ] **T6.1 Spec validator.** `src/core/sceneSpec.ts` per D5.2 with the limits and the target grammar; returns errors with path and allowed values, and the target list. Profile label rule (60%, needs 10 or more profile labels).
  Tests: one passing spec and one test per error type; unknown target; reserved kinds `chat`, `terminal`, `editor` rejected with the `use_tsx` hint; no click beat; secrets rejected; size limits. (R4.2, R4.4, R4.7)
- [ ] **T6.2 Layout and timeline.** `remotion/src/kit/spec/layout.ts` (numbers equal `src/core/layoutRules.ts`, tested) and `timeline.ts` (pure).
  Tests: every target box is inside the safe margin for max-size specs; cursor move is 0.7 s; click is after arrival; last hold is at least 0.6 s; zoom is 1.25 and eased; `at` and `cue` start times. (R7.2 to R7.5, R7.7)
- [ ] **T6.3 Components.** `AppShell`, `DataTable`, `FormPanel`, `Modal`, `Toast`, `KpiCards` in `remotion/src/kit/spec/` on Stageshow parts, with `data-dc-id` attributes and light or dark `look`.
  Tests: each renders at 1920x1080 in the runtime-gated render test with body text 24 px and no clipped text (L1 clean). (R4.3, R4.5, R7.3)
- [ ] **T6.4 `SpecScene` and the template.** `SpecScene` inside `SceneFrame`, `StageSurface` and `FauxCursor`; host writes the fixed `Scene.tsx` template and `spec` into `props.json`; export from `@dc/kit`; regenerate `kit-api.md`.
  Tests: runtime-gated render of the gold `spec.json` passes L1 with a visible cursor and click; the measured `data-dc-id` rects match the `layout.ts` formulas within 2 px. (R4.1, R4.4)
- [ ] **T6.5 Tools and mode.** `write_scene_spec`, `use_tsx`, `write_plan` registered for `scene-builder` in `sceneTools.ts`; `scene.mode` rules (`auto`, `spec`, `tsx`); spec errors share the fix budget; profile `look` fills the spec before render.
  Tests (fake ports and a scripted fake model): spec path end to end with one error then success; `use_tsx` returns the guide and unlocks TSX; `spec` mode refuses `use_tsx`; `tsx` mode hides the spec tool; `record` and `card` scenes never get the spec path. (R4.6)
- [ ] **T6.6 Spec skill and prompt.** `skills/scene-builder/SPEC.md` (schema, rules, targets, one gold spec) and `examples/spec.json`; `rolePromptFor` spec path from it (about 6 KB).
  Tests: `spec.json` validates; spec prompt is at most 8 KB; the `auto` prompt names `use_tsx`. (R1.4, R4.6)
- [ ] **T6.7 CHECKPOINT: look of the spec scene.** I render the gold spec scene locally (no model) as still frames and a preview and show them, beside the real app's screenshot from T3.5.
  Stops for you: does it look like a product video?

## M7. Plan step (R9)

- [ ] **T7.1 Plan validator and tool.** `src/core/scenePlan.ts` (2 to 6 regions, labels from the profile or narration, beats map to cues, at least one click, beats cover half the cues). `write_plan` in the TSX path; `write_scene` returns "call write_plan first" while `planStep` is on and no plan exists; one retry, then accepted with a note; plan saved as `plan.json` and echoed.
  Tests: each rule; the retry limit; `planStep=false` skips; the spec path never asks for a plan. (R9.1 to R9.3)

## M8. UI (R11)

- [ ] **T8.1 Mock file.** Save the approved mock as `docs/mockups/scene-stage.html` (same chip, one picker, loop count, Pause, stopped and no-vision states).
  Done when: it opens in a browser and shows the four states.
- [ ] **T8.2 Job view data and events.** `JobView.scenes[i].models` and `.critic` per D11, built from `ModelState`, `visionOf` and `CriticLoop`; `sceneCritic` event on the bus; no polling.
  Tests: view model unit tests for each vision and loop state; the event updates the view. (R11.2, R11.7)
- [ ] **T8.3 Role pick in the host.** Message `pickRoleModel`; `pickModelUi(models, { role, visionOf })` with usable models first, tags, and the "Not usable as critic" group; save to `ui.roleModel.<jobId>.<role>`; no effect on a running build.
  Tests: list order and tags; a no-vision pick shows the message and saves nothing; the saved pick is read at the next `runRole`. (R11.3, R8.9)
- [ ] **T8.4 Webview chips.** Two chips in `SceneDetail` with the existing `.model-chip` styles, vision mark, tooltips, `aria-label`s, and the no-vision note with a `Pick critic model` button.
  Tests (harness): three vision marks; unset critic; note shown once; keyboard order; both themes. (R11.2, R11.5)
- [ ] **T8.5 Loop controls.** `Review 1 of 2`, `Job 3 of 6`, progress bars, Pause and Resume, Stop, stop reason in words, `Review this scene`, log links (`openCriticLog`).
  Tests (harness): running, paused, stopped (each reason), done; Pause posts the message; links post the right file. (R11.6 to R11.10)
- [ ] **T8.6 UI evidence.** Run the webview harness and save screenshots of each state to `docs/evidence/scene-stage/`.
  Done when: screenshots are saved and listed with the commit.

## M9. Finish

- [ ] **T9.1 Docs.** README section: what the checks do, the settings, the vision rule, how to read `checks-<n>.txt` and `critic-<n>.json`, the limits, and a plain line that nothing was tried with a real Bedrock or vision model. Update `docs/` where roles or tools are listed.
  Done when: links and setting names match `package.json` (a small test checks the names). (R10.4)
- [ ] **T9.2 Full check and package.** `npm run check`, `npm run test:int`, runtime-gated tests, `npm run package`, `scripts/vsix-contents.mjs` (no `pngjs` or probe files that must not ship; runtime payload includes `check-scene.mjs` and `profile-url.mjs`).
  Done when: all green and a VSIX is built. Output shown.
- [ ] **T9.3 CHECKPOINT: live run (yours).** You install the VSIX and run one job with your Bedrock builder and, if you have one, a vision critic. Things to look at: spec scene looks like the app; the free-check text is useful; round counts and Pause work; the unknown-vision mark for your Bedrock models.
  Stops for you. This needs your accounts and real models. I do not claim it works until you report.
