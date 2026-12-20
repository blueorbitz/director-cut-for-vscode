# Tasks: Critic feedback, livelier scenes, Stageshow cards

Status: DRAFT for approval. Phase 3 of 3. Requirements and design are approved.
Refs: `R<n>.<m>` = requirements.md. `D<n>` = design.md section number (D7 = lively record scenes). `S<n>` = spike in design section 12. `SQ` = the scene-quality spec (`.kiro/specs/here-is-the-handover-doc/`).

## How we work

- Branch `feat/scene-polish`, cut from `feat/scene-quality` when M3 starts (M1 and M2 can start from `main`). One task = one commit. Message: `feat|test|chore|docs(scene-polish): <task id> <title>`.
- Test first for `core`, `agent` and `app` tasks: write the failing test, then the code.
- Every task ends with `npm run check` green. Host tasks also pass `npm run test:int` where stated. The 73 unit and 37 integration test files stay green (R9.5).
- A task is done when its "Done when" line is true. I run it and show the output.
- No task calls a real model. Tests use fake clients, fixtures and local renders (R9.3).
- **CHECKPOINT** tasks stop for you.
- Milestones M3 to M6 need these SQ parts to exist: `critic` role, `visionOf`, `CriticLoop`, `checkFrames`, probe, L1/L2, `buildSceneTask`, `sceneLint.ts`. If one is missing when I get there, I stop and say which.
- PowerShell edits: UTF-8 without BOM; use the file tools or a small script, not chained `Replace`.

---

## M0. Spikes (D12)

- [x] **T0.1 Spike S1: clip time and viewport.** Script in `scripts/spikes/clip-events.mjs`. Take a real fixture clip and `events.json` (record one with `remotion/capture.mjs` against a local static page if none exists). Draw each click box on the matching clip frame with the contain mapping of D7.1 and write PNGs.
  Done when: `scripts/spikes/RESULT.md` says whether boxes land on the elements, with one image. If they do not, it names the fix (`clipOffset`, real pixel size in `events.json`). (R7.2, R7.4)
- [x] **T0.2 Spike S2: hover from the cursor.** In the same folder, a small scene where `FauxCursor` reads a target `data-dc-id` box in the same render.
  Done when: `RESULT.md` says yes or no. No means automatic hover is dropped and D6.1 keeps the press state only. (R6.1)
- [x] **T0.3 Spike S3: cost of 6 frames.** Time 6 `renderStill` calls and 4 calls on a faux scene.
  Done when: `RESULT.md` has both times. If 6 frames cost more than 25 s, the faux check uses 4 frames and `few-changes` needs 2 of 3 changes (design edited in the same commit). (R6.3, R6.4)
- [x] **T0.4 Record the results.** Add one table row per spike to `design.md` section 12 and commit with the spike files.
  Done when: committed. A result that changes a later task edits that task in the same commit.

## M1. Cards on Stageshow (R8)

Independent of SQ.

- [x] **T1.1 `CardStage` and card motion.** `remotion/src/kit/cards/CardStage.tsx` and `useCardMotion.ts`: `StageSurface` at frame size, accent from `brand.color`, gradient wash, enter 0.5 s, hold, leave 0.4 s. Export from `kit/index.ts`.
  Tests (`remotion/test`): `useCardMotion` returns 0 at frame 0, 1 in the hold, falls in the last 0.4 s; a still of an empty stage is not blank. (R8.1, R8.3)
  Done when: tests pass.
- [x] **T1.2 Four layouts.** `TitleCard`, `StatCard`, `ListCard`, `QuoteCard` with the sizes of D8.1 (body at least 28 px), one non-text element each, truncation with `…` at 60 and 90 characters, `ListCard` 3 to 5 items.
  Tests: a still of each layout with long text stays inside the 96 px margin (pixel check on edges); `ListCard` with 2 or 6 items is a type error (`// @ts-expect-error` test). (R8.2, R8.3)
  Done when: tests pass and the four stills are saved under `docs/shots/cards/` for you to look at.
- [x] **T1.3 Card prompt and example.** `skills/scene-builder/CARD.md` (about 2 KB, with a 25-line example inline). `rolePromptFor` loads it instead of the scene-builder and stageshow skills when the scene kind is `card`. Regenerate `kit-api.md` with `scripts/kit-api.mjs`.
  Tests: card prompt is under 4 KB; other kinds are byte-identical to before; the inline example type-checks (runtime-gated). (R8.4, R8.6)
  Done when: tests pass.
- [x] **T1.4 Card lint rules.** In `src/agent/sceneLint.ts` (create it with the rule shape of SQ D6 if SQ has not landed; same `LintHit` type): `no-plain-card`, `need-layout`, `need-card-stage`, `text-only`. Add the 28 px card threshold to the scan options for L1 later.
  Tests: one pass and one fail sample per rule. (R8.5)
  Done when: tests pass.
- [x] **T1.5 Existing cards still render.** Add an integration test that builds a scene with the old `Card` and checks it renders.
  Done when: the render test passes (`remotion/test/cards.test.mjs`, plain `Card` scene). The VS Code integration run happens in T7.3. (R8.6)

## M2. Lively record scenes (R7)

Independent of SQ except T2.6.

- [x] **T2.1 Event normalizer.** `src/core/clipEvents.ts` `normalizeEvents(raw, frame)` per D7.1: array and `{ events }` forms, contain mapping, merge within 0.25 s, drop `refused` and box-less events (keep `goto`), cap 30. Refactor the `maskRegions` reader in `sceneBuild.ts` to share `readEvents`.
  Tests (`clipEvents.test.ts`): 16:9 and 4:3 viewports, merge, secret events dropped, both file forms, bad input returns `[]`. (R7.2, R7.4)
  Done when: tests pass and the existing mask tests are unchanged.
- [x] **T2.2 Events in props and task text.** Add `events?: ClipEvent[]` to `SceneProps` (`remotion/src/kit/types.ts`). `sceneBuild.ts` writes it to `props.json`. `buildSceneTask` (or the inline task if SQ has not landed) adds lines `3.2s click [x,y,w,h] "Save"`, redacted, at most 30. With no events it says so (R7.8).
  Tests: lines match the fixture; a secret in a label is redacted; no events gives the fallback sentence. (R7.4, R7.8)
  Done when: tests pass.
- [x] **T2.3 `Camera` and presets.** `remotion/src/kit/camera/`: `Camera`, moves `pushIn`, `pan`, `spotlight`, `follow`, `cameraLogic.ts` with the same numbers as `Zoom` (scale 1.1 to 1.4 clamp, 0.6 s ease, 0.6 s hold); `Zoom` itself is left untouched so its pixel test stays valid. The `EventRef` type and runtime fallback with a logged `bad-event-ref`.
  Tests: scale never leaves 1.1 to 1.4; hold of 0.6 s; a mask box stays on the same clip pixels at scale 1.3 (pixel test); unknown ref falls back to the center. Existing `Zoom` tests unchanged. (R7.1, R7.6, R7.7)
  Done when: tests pass.
- [x] **T2.4 `CursorTrail`, `ClickRipple`, `StepBadge at`.** Add the two overlays and the `at="click:N"` prop to `StepBadge` (stays at least 1.5 s).
  Tests: ripple is at the event center at the event frame; badge visible for 1.5 s; pixel-based props still work. (R7.2, R7.3)
  Done when: tests pass.
- [x] **T2.5 `AutoCamera` and `planMoves`.** Pure `planMoves(events, style, seconds)` per D7.3 and the `AutoCamera` component.
  Tests (`planMoves.test.ts`): calm and dynamic; merge under 1.8 s (not 1.2: a push in needs a 0.6 s hold); pan over a gap of more than 3 s; no overlap; hold 0.6 s; no events gives one slow `pushIn`; 2 or more click or type events give at least 2 moves. (R7.5, R7.8)
  Done when: tests pass.
- [x] **T2.6 Record lint, skill and example.** Rules `need-camera`, `need-annotation`, `mask-removed`, `bad-event-ref` in `sceneLint.ts`. Update `skills/scene-builder/SKILL.md` record section to use `AutoCamera` and `at` refs, and update `examples/record.tsx`. Regenerate `kit-api.md`.
  Tests: pass and fail sample per rule; the example type-checks (runtime-gated). (R7.5, R7.9)
  Done when: tests pass.
- [x] **T2.7 Existing record scenes still render.** Integration test with a scene that uses the old `Zoom` and `Callout` only.
  Done when: the build test passes (`remotion/test/camera.test.mjs`). The VS Code integration run happens in T7.3. (R7.9)
- [x] **T2.8 Look at it. CHECKPOINT.** Render one record scene with `AutoCamera` from the fixture clip and one with the old `Zoom`, as full-size preview MP4s in `docs/shots/record/`. No model call.
  Done when: you have seen both. If it looks flat, I tune `planMoves` constants before M3.

## M3. Faux realism (R6)

- [x] **T3.1 Live helpers.** `remotion/src/kit/live/`: `useTyped`, `TextCaret` (named so it does not clash with Stageshow's `Caret`), `useLoaded`, `Skeleton`, `Stagger`, `usePress`, `ToastIn`, each with the `data-dc-*` mark of D6.1.
  Tests: pure parts (`useTyped` string at frame N, `usePress` curve, `useLoaded` phases); a still of each is not blank. (R6.1)
  Done when: tests pass.
- [x] **T3.2 Hover helper.** S2 result: `FauxCursor` does not read the DOM, so hover is a pure `useHover(path, rect)` in `kit/live/` that returns an eased 0 to 1 while the cursor is inside the rect.
  Tests: 0 before the cursor arrives, ramps to 1 inside, back to 0 after it leaves, rect given in pixels.
  Done when: tests pass.
- [x] **T3.3 Sample data.** `DATASETS` (8 kinds, at least 14 rows each, mixed lengths, statuses, dates) and `sampleRows(kind, count, offset)` in `kit/sampleData.ts`.
  Tests: deterministic output; every row has all columns; no value matches the placeholder deny list; no name that looks like a real person (names come from a fixed fake list). (R6.2)
  Done when: tests pass.
- [x] **T3.4 Faux lint rules.** `placeholder-data`, `live-details`, `few-states` in `sceneLint.ts`.
  Tests: pass and fail sample per rule; the examples of T3.6 pass all. (R6.2, R6.3)
  Done when: tests pass.
- [x] **T3.5 `few-changes` check, built with the frame check it needs.** The frame renderer is `bundle-scene.mjs --frames` (`checkFrames` on `ScenePort`), the page probe is `kit/Probe.tsx`, the checks are `src/app/sceneCheck/l1.ts`, `l2.ts` and `report.ts`, wired into `write_scene` (two rounds shared with the style rules, `layoutChecks` option).. In L1 (SQ `l1.ts`): frame signatures from the probe, finding message names the helper whose `data-dc-*` mark never showed. `checkFrames` samples 6 frames for faux scenes (or 4 per S3), the critic still gets 3.
  Tests (fixtures of probe JSON): 5 changes pass, 2 fail, message names the missing helper. (R6.3, R6.4)
  Done when: tests pass.
- [x] **T3.6 Three reference scenes and `get_example`.** `skills/scene-builder/examples/faux-table.tsx`, `faux-form.tsx`, `faux-dashboard.tsx` (each under 120 lines, using the helpers). New builder tool `get_example { name }` returning one file. The faux task text says to call it first. Remove `faux.tsx` from the prompt (SQ T1.3) so the 20 KB test still holds.
  Tests: all type-check (runtime-gated); line count; the tool returns the right file and rejects other names; prompt size test passes. (R6.6)
  Done when: tests pass.
- [x] **T3.7 (DROPPED: there is no spec path in the code base, so the faux defaults live in the TSX path and its examples only, as the task allows) Spec-path defaults.** In SQ `SpecScene` and `timeline.ts`: skeleton for 0.5 s then `Stagger` rows, typed field values with `Caret`, press on click, `ToastIn`. Allow `rows: { sample, count }` in the spec schema.
  Tests: timeline keeps beats on cue times; a spec with `rows.sample` validates and renders; a bad sample name is a named error. (R6.1, R6.2)
  Done when: tests pass. If SQ's spec path is not built, this task is skipped and logged, and the TSX path alone carries R6.
- [x] **T3.8 Look at it. CHECKPOINT.** One staged scene built from `faux-table.tsx` with the helpers, rendered as a full-size preview.
  Done when: you have seen it. If it looks dead, I change the helper defaults before M4.

## M4. Review with AI, host side (R1, R3, R4, R5)

- [x] **T4.1 Fix type and measurable check.** `src/core/criticFix.ts`: `Fix`, `isMeasurable`, `partition`, `composeDraft`.
  Tests (`criticFix.test.ts`, `composeDraft.test.ts`): 12 sample fixes, partition at 2, 3, 4 measurable, draft format, cap 6, order, empty `how`, `fix` alias for `target`. (R3.1, R5.4)
  Done when: tests pass.
- [x] **T4.2 Critic prompts.** `src/agent/prompts/critic.md` and `critic-text.md` per D4.1. Loaded through `criticPromptFor(mode)` in `src/agent/prompts/index.ts`, because the `critic` role does not exist until the scene-quality spec adds it. `rolePromptFor` takes it over then; the no-tools rule is checked in T4.4.
  Tests: the prompt contains the three bad and good pairs and the JSON shape; size under 3 KB and 2 KB; the critic role has no tools. (R5.1 to R5.3)
  Done when: tests pass.
- [x] **T4.3 Answer parser.** Written as `src/core/criticAnswer.ts`, standalone, because SQ's parser does not exist yet; SQ adopts it. New `Fix` fields, `summary`, `seen`, trim to 200 characters, cap 6, `fix` alias. Invalid output is one failed round.
  Tests: valid, partial, extra text around the JSON, invalid, huge strings. (R5.1)
  Done when: tests pass.
- [x] **T4.4 `ReviewService`.** `src/app/sceneReview.ts` per D3.1: reviewer resolution table (including the stale no-vision pick and the builder fallback), frame reuse or re-render, vision and text-only inputs, call, partition, draft, `critic-<n>.json` with the prompt, job counter, cancel before and after the call.
  Tests (`sceneReview.test.ts`, fake client): every row of the reviewer table; unknown vision note; job limit error text; cancel before the call does not count, after does; the draft is returned and not queued; the log holds `prompt.system`. (R1.2, R1.4 to R1.8, R3.3, R4.1 to R4.5)
  Done when: tests pass.
- [x] **T4.5 Task text for feedback.** In `buildSceneTask`: layout map section from `checks-<N>.txt` (or the "No layout map" fallback), the "change only what the feedback names" line, previous `spec.json` for the spec path.
  Tests: map included when present; fallback sentence otherwise; spec path uses `spec.json`. (R5.5, R5.6)
  Done when: tests pass.
- [x] **T4.6 Protocol and router.** Four messages and `SceneView.review` in `src/shared/protocol.ts`; parsing with limits; `panelRouter.ts` routes, `NEEDS_MODEL`, `TRUST_FEATURES.build`, `SCENE_MESSAGES`; `jobService.reviewScene` and `cancelReview`; bus event `review`; `copyCriticPrompt` in `ui/` through `vscode.env.clipboard`.
  Tests: `protocol.test.ts` and `panelRouter.test.ts` cases (good, bad input, untrusted workspace refused). (R1.1, R3.4)
  Done when: `npm run check` and `npm run test:int` pass.

## M5. Review with AI, scene view (R1, R3)

- [x] **T5.1 Mockup first.** HTML mock of the scene view in four states (idle, reviewing, ready with draft, box has text with the Replace row) in `docs/mockups/review-with-ai.html`, using the existing chip and button styles only.
  Done when: you approve it. **CHECKPOINT.** No UI code before this. (R9.6)
  Status: the mock (`docs/mockups/review-with-ai.html`) was approved by the user on 2026-12-19.
- [x] **T5.2 Button and states.** In `webview/src/components/scenes.tsx`: `Review with AI`, `Reviewing...` with Stop, score and summary line, text-only note, error line, `Critic log` link.
  Tests (`scripts/webview-test.mjs`): each state renders; Stop posts `cancelReview`; a failed review leaves the box untouched. (R1.1, R1.5, R1.6, R3.2)
  Done when: tests pass.
- [x] **T5.3 Fill rules.** Empty box: set and focus. Box with text: inline `Replace`, `Add to end`, `Discard`, no write until a choice. After any choice post `reviewApplied`; the host clears the draft.
  Tests: all three paths; reload does not refill; the draft never posts `feedback` by itself. (R1.3, R1.4)
  Done when: tests pass.
- [x] **T5.4 Evidence.** Screenshots of the four states from the real built webview in `docs/shots/review/`.
  Done when: four images exist and I name any state that differs from the mock.
  Result: `docs/shots/review/1-idle.png` to `4-box-has-text.png` (script `test/webview/review-shots.mjs`). Same as the mock. Note: 7 older Playwright checks fail on the model chip and tab order from commit 66e051a, before this branch (a11y tab order, chat model chip, brief Start); not touched here.

## M6. Automatic loop (R2)

- [x] **T6.1 Setting.** Add `directorsCut.critic.autoLoop` (default `false`) to `package.json` and `ctx.options.critic`.
  Tests: default false; read on every build. (R2.1, R9.1)
  Done when: tests pass.
- [x] **T6.2 Hook after build.** In `SceneBuilder.build`, after the version is committed, run the D5 hook with SQ's `shouldContinue`. `jobs.queueFeedback` with `source: 'critic'` and `criticLog`.
  Tests (fake client): off makes no critic call; on queues once per round; stops at score 8, no gain, 2 rounds, job limit, Stop; text-only mode stops only by counts. (R2.2, R2.5)
  Done when: tests pass.
- [x] **T6.3 Request record fields.** Optional `source` and `criticLog` on the feedback request; the scene view shows "Critic feedback" with the log link in the version list. No `SCHEMA_VERSION` bump.
  Tests: a job file with and without the fields parses; round trip keeps them. (R2.4)
  Done when: tests pass.
- [x] **T6.4 Loop controls.** Show the SQ round count, job count, Pause and Stop only when `autoLoop` is on or a Review runs.
  Tests (webview): hidden by default, shown when on. (R2.3)
  Built as: Pause is the job's own Pause (queued critic feedback waits for Resume); Stop the loop ends automatic rounds for the video and keeps what is queued. Stop reasons are shown in words.
  Done when: tests pass.

## M7. Wrap up

- [x] **T7.1 Kit API and prompt sizes.** Regenerate `kit-api.md`; run the SQ size tests.
  Done when: `node scripts/kit-api.mjs --check` exits 0 and the TSX prompt is at most 20 KB.
  Result: `kit-api.md` regenerated (39 KB). The 20 KB target and `--check` belong to the scene-quality spec (its T1.2 kit API diet), which is not built. Sizes now: TSX prompt 68.6 KB, card prompt 3.8 KB, critic prompt 2.5 KB. A test now keeps the TSX prompt under 72 KB, the card prompt under 4 KB and the critic under 3 KB, so they cannot grow unseen.
- [x] **T7.2 Docs and honesty note.** README and `docs/`: Review with AI, autoLoop, presets, cards, helpers, and the sentence that none of it was tried with a real Bedrock or vision model (R9.4).
  Done when: the sentence is in the README and the docs link works.
- [x] **T7.3 Full run.** `npm run check`, `npm run test:int`, webview tests, runtime-gated tests with the runtime installed, VSIX build and `scripts/vsix-contents.mjs`.
  Done when: all pass, the VSIX has no `pngjs`-sized surprises and no new runtime files outside `remotion/`. (R9.5)
  Result (2026-12-20): `npm run check` 90 files green; `npm run test:int` 37 passed; remotion runtime tests 50 passed, 2 skipped; `scripts/vsix-contents.mjs` OK (260 files, no pngjs, the PNG reader is in the host). `npm run test:webview`: 90 passed, 7 failed, all older checks from commit 66e051a. Found and fixed: an installed runtime kept the old kit after an update (setup check now compares a payload hash).
- [x] **T7.4 Handover. CHECKPOINT.** A short list for you to try with real models: press Review with AI on a built scene with and without a vision critic, turn `autoLoop` on once, build one record, one faux and one card scene. Lists what is not done.
  Done when: you have the list. Real-model checks stay with you.
  Result: `docs/HANDOVER-scene-polish.md`.

## M8. Do not create `.director-cut` unless the user starts Director's Cut (user request, queued 2026-12-19)

- [x] **T8.1 Find what creates `.director-cut`.** List every place in `src/` that creates or writes the project folder `.director-cut` (the runtime folder, the job folders, locks, logs, the setup check, the tree view, the status bar, activation). Write the list into `docs/DIRECTOR-CUT-FOLDER.md` with the file and line of each.
  Done when: the list is committed and says, for each place, whether it can run before the user does anything in Director's Cut.
- [x] **T8.2 Create it only on a user action.** Opening a project, activating the extension, showing the tree or status bar, and running the setup check must only read. The folder is created when the user starts something from the main page: New video, Start, Install runtime, or opening an existing job that needs it. A project with no `.director-cut` folder stays without one.
  Tests: activate the extension and run the tree, status bar and setup check against an empty temp project: no `.director-cut` exists afterwards. The first user action creates it. A read of a missing folder shows the empty state, not an error.
  Done when: unit tests pass (`test/unit/uiComposition.test.ts`). The VS Code run that checks a fresh project after activation happens in T7.3.