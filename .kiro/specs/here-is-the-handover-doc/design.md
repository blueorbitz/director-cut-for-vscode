# Design: Scene quality for every model

Status: DRAFT for review. Phase 2 of 3 (requirements approved and committed in 1eb1204, tasks next).
Traces to `requirements.md` (R1 to R11, D1 to D6). Branch: `feat/scene-quality`.
Code read for this design: `src/app/sceneBuild.ts`, `src/agent/tools/sceneTools.ts`, `src/agent/sceneScan.ts`, `src/agent/prompts/index.ts`, `src/agent/modelPicker.ts`, `src/agent/modelClient.ts`, `src/agent/vsCodeModelClient.ts`, `src/ui/roleOverrides.ts`, `src/ui/hostServices.ts`, `src/infra/sceneTools.ts`, `src/core/ports.ts`, `scripts/kit-api.mjs`, `remotion/src/kit/*`, `webview/src/components/{scenes,shell}.tsx`, `skills/scene-builder/SKILL.md`. Nothing here was run against a real model.

## 1. Principles

1. **Code does what code can do for free.** Profile, lint, render checks and layout come from code. Models are called only to write the scene (and, when a vision model exists, to review it).
2. **The model gets a smaller job.** The default job is a short JSON spec, not 150 lines of TSX. Free TSX is the escape hatch (D1).
3. **Findings are text.** Every check ends as plain text in the `write_scene` or `write_scene_spec` result, so a model with no vision can act on it.
4. **Bounded loops.** Every loop has a counter, a limit and a visible stop reason. The user can pause it (R11).
5. **A failed check never fails the scene.** Check code is advice. It adds a note and the scene is kept (R6.7).
6. **Same layer rules as the main design.** `core` has no `vscode` import. New pure logic sits in `core` or `agent` and is unit tested. Heavy work runs in the runtime child processes.

## 2. Overview

```
 brief + storyboard
        |
        v
 [Profile]  app-profile.json + reference/*.png        (once per job, no model)   R3
        |
        v
 [Voice]    cues.json, audio                           (exists today)
        |
        v
 [Task text] narration + cues + brand + look + profile summary                   R2
        |
        v
 Builder run (role scene-builder), path chosen by directorsCut.scene.mode        R4
   spec path (default):  write_scene_spec(spec)  -> validate -> render
   tsx path (escape):    use_tsx(reason) -> write_plan -> write_scene(code)
        |                       lint (R5) + type check (exists)
        v
 [Bundle + 4 frames]  (once per write)                                           R6
        |
        v
 [L1 pixel + DOM checks] + [L2 text map]  (free)  -> findings text, max 2 rounds
        |
        v
 [Critic]  only if a vision model is set and L1/L2 are clean or spent            R8
        |    score >= 8 | no gain | 2 rounds | 6 job calls | user Pause or Stop
        v
 write result text -> builder fixes -> write again   (or the scene is kept)
        |
        v
 existing finishStep: preview.mp4, commit version
```

Per-scene worst case: 3 type fixes (exists), 2 free-check rounds, 2 critic rounds. Typical case for the spec path: 1 write, 0 type errors, 0 to 1 free-check round.

## 3. Prompt diet and task text (R1, R2)

**Generated kit API** (`scripts/kit-api.mjs`): one line per export, in the form `Name(props) - one sentence`, props written once as `key?: type`. Long unions get a name in a `Types:` block, once. Exclusion list `KIT_API_EXCLUDE` in the script holds `Stage`, `Act` and the timer parts (the exact names are fixed by task 1.1 after listing the exports). The script gains `--check`, which exits non-zero when the committed `src/agent/prompts/kit-api.md` differs from a fresh run. A unit test runs `--check` when the runtime is installed and is skipped (not failed) when not, like the existing runtime tests.

**Prompt by path** (`rolePromptFor(role, { mode })` in `src/agent/prompts/index.ts`):

| Path | Parts | Target size |
|---|---|---|
| spec | role prompt, untrusted rules, `skills/scene-builder/SPEC.md` (schema, rules, one gold spec) | about 6 KB |
| tsx | role prompt, untrusted rules, `scene-builder` skill, `stageshow` skill, kit API, gold TSX | about 15 KB (limit 20 KB, tested) |
| critic | `prompts/critic.md` only | about 2 KB |

In `auto` mode the first prompt is the spec path plus one sentence: "If this scene needs something the spec cannot express, call `use_tsx` with a one-line reason." `use_tsx` returns the TSX guide (skill, kit API, gold TSX) as its tool result and unlocks `write_plan` and `write_scene`. Cost of the escape hatch is paid only when used.

**Gold examples** live in `skills/scene-builder/examples/`: `faux.tsx` and `record.tsx` (each under 120 lines) and `spec.json`. They are loaded with the same raw-text mechanism as the skills. An integration test type-checks both TSX files with the runtime `tsc` and validates `spec.json` with the validator in section 5. Nothing in the prompt contradicts the skill: the `Act` and `Stage` mention is gone from the reference.

**Task text** is built by a new pure function `buildSceneTask(input)` in `src/app/sceneTask.ts`, replacing the inline array in `codeStep`. Inputs: scene (id, title, kind, seconds), narration, cues (`[{index, start, end, text}]` in seconds), brand, `look`, feedback, previous Scene.tsx note, profile summary, path. Output sections: Scene, Narration with cue times, Look (theme, accent, font), App profile summary (at most 3 KB: colors, fonts, radius, 40 labels, region kinds), Rules for this path. With no cues the section says "No cues. Scene length N seconds." (R2.3).

## 4. App profile (R3)

**File:** `<job folder>/reference/app-profile.json` plus `reference/*.png` (at most 4 screenshots).

```ts
interface AppProfile {
  version: 1;
  source: { kind: 'url' | 'folder'; ref: string };   // ref is the url or the relative folder, never an absolute home path
  theme: 'light' | 'dark';
  colors: { bg: string; surface: string; text: string; muted: string; border: string; accent: string; ok?: string; danger?: string };
  fonts: { body: string; mono?: string };
  radius: number;            // px, median of buttons and cards
  spacing: number;           // px, base step
  regions: Array<{ kind: 'sidebar' | 'header' | 'table' | 'form' | 'cards' | 'modal' | 'chat' | 'editor'; box?: [number, number, number, number]; labels: string[] }>; // box as fractions
  labels: string[];          // up to 60 visible texts, unique, most frequent first
  pages: Array<{ title: string; route?: string }>;
  screenshots: string[];     // relative names under reference/
  notes: string[];           // what was replaced or skipped, for the user
}
```

**When:** once per job, at the first scene build that needs it (`faux` scenes, and `record` scenes for callout placement, D4). Cached by the file. Deleting `reference/app-profile.json` makes the next build redo it. A `ProfileService` in `src/app/profile.ts` owns this and is called from `SceneBuilder.build` before `codeStep`. It runs under the existing build signal, so Stop cancels it (R3.3).

**URL source** (`remotion/profile-url.mjs`, run through a new `ProfilePort.fromUrl(url, outDir, authState?, signal)` in `src/core/ports.ts`, implemented in `src/infra/profile.ts` the way `bundleAndStill` is): Playwright Chromium opens the page at 1920x1080, waits for network idle (10 s cap), and evaluates one in-page function that returns computed colors (most frequent non-transparent background, text and border colors by area), fonts (most used `font-family`), radius and spacing (medians), region boxes (by tag, role and class heuristics: `nav`/`aside`, `header`, `table`, `form`, dialog) and visible texts (headings, buttons, links, labels, table headers, nav). It takes up to 4 screenshots (the page, then each of up to 3 same-origin nav links). The URL goes through the existing `classifyUrl` and `trustedRunUrls` check used by `captureHook`: the profile never opens a URL the user has not allowed, and it uses the stored auth state the same way (no new sign-in path). If Playwright Chromium is missing, step 5 below applies.

**Folder source** (`src/app/profile/folder.ts`, pure, takes a file reader so it is unit tested on `test/fixtures/app-profile/`): reads, with caps of 200 files and 200 KB each and skipping `node_modules`, `.git`, `dist`, `auth`, `.env*`: Tailwind config (`theme.extend.colors`, `fontFamily`, `borderRadius`), CSS files for `:root`/`.dark` custom properties, `theme.*` files, `package.json` name, route files (Next `app/**/page.*`, `pages/**`, React Router `path:` strings) and page titles (`<title>`, first `<h1>` text, string props named `title`, `label`). Colors resolve from the variables; unknown values are left out, not guessed.

**Redaction (R3.4):** every label and title goes through `ctx.redactor.redact` and `containsSecret`. Strings matching an email, a long hex or base64 token or a phone number are replaced with neutral samples (`name@example.com`, `Alex Morgan`) and noted in `notes`. Screenshots are not redacted by pixel (a limit, stated in the README): they are attached only to a vision model's task, and the user sees them in the job folder.

**Failure (R3.5):** any error returns no profile and one warning naming the cause ("Playwright Chromium is not installed", "The app did not answer", "No theme files found"). The build goes on without profile text.

**Attach (R3.6):** with a vision builder the first screenshot goes into the task as an image part (section 8). Otherwise only the text summary is sent.

## 5. Spec-driven faux scenes (R4)

### 5.1 The spec

```jsonc
{
  "version": 1,
  "look": { "theme": "light", "accent": "#2563eb" },          // optional; the host fills it from the profile
  "shell": { "kind": "sidebar-app", "title": "Acme Console", "nav": ["Projects", "Jobs"], "active": "Jobs" },
  "regions": [
    { "id": "kpis", "kind": "kpis", "items": [{ "id": "open", "label": "Open jobs", "value": "12", "delta": "+2" }] },
    { "id": "tbl", "kind": "table", "cols": ["Name", "Status"], "rows": [["Nightly build", "Running"], ["Deploy", "Queued"]] },
    { "id": "dlg", "kind": "modal", "title": "Run job?", "body": "Starts on staging.", "actions": ["Cancel", "Run"] },
    { "id": "ok", "kind": "toast", "text": "Job started", "tone": "ok" }
  ],
  "beats": [
    { "cue": 0, "cursor": "tbl.row1", "click": true },
    { "cue": 1, "show": ["dlg"], "cursor": "dlg.run", "click": true, "zoom": "dlg" },
    { "cue": 2, "hide": ["dlg"], "set": { "tbl.row1.status": "Running" }, "show": ["ok"], "zoom": null }
  ]
}
```

- `shell.kind`: `sidebar-app`, `topbar-app` or `plain`. `regions[].kind`: `table`, `form`, `kpis`, `modal`, `toast`, `text`. The first release ships `AppShell`, `DataTable`, `FormPanel`, `Modal`, `Toast`, `KpiCards` (D6); `text` is a plain paragraph block. `Chat`, `Terminal` and `Editor` are named in the schema as reserved and rejected with "not available yet, use free TSX" (the model can then call `use_tsx`).
- **Targets** are ids: `<region>` (the region), `<region>.row<N>` and `<region>.row<N>.<column key>` (1-based row, column key is the lowercased header), `<region>.<fieldId>` for form fields, `<region>.<itemId>` for KPI items, `<region>.<button slug>` for modal actions and the form submit (`dlg.run`). The validator builds the full target list from the spec, so a target is checked against what exists (R4.4).
- **Beats** run in order. `cue` is an index into `props.cues` (the beat starts at that cue's start second); `at` (seconds) may replace it. `cursor` moves to a target (0.7 s, eased) and `click` clicks after arrival. `set` changes the text of a cell, field or KPI value. `show`/`hide` toggle `modal` and `toast` regions (they start hidden). `zoom` names a target to focus (1.25) or `null` to return to full frame.
- **Limits (so text can stay at 24 px and fit):** at most 5 regions, 8 table rows, 6 columns, 8 form fields, 4 KPI items, 12 beats, 40 characters per label, 120 per body, spec under 16 KB.

### 5.2 Validation

`src/core/sceneSpec.ts` is a hand-written validator with no dependency (zod is not in `remotion/package.json` or the host bundle and one schema does not justify it). It returns `{ ok: true, spec, targets } | { ok: false, errors: [{ path, message, allowed? }] }`. An error names the path (`regions[1].rows[3]`) and the allowed values or limit. It also checks: unique region ids (`^[a-z][a-z0-9-]*$`), targets exist, `cue` index within `props.cues` length, beats ordered by time, no beat within 0.6 s of the scene end after a `set` (the hold, R7.4), at least one cursor beat with `click: true` and one `set` or `show` (something changes), and the secrets scan (R4.7: `containsSecret` and the redactor on every string).

Profile label check: when the profile has 10 or more labels, at least 60% of `shell.nav`, column headers, field labels and button labels must appear in `profile.labels` (case-insensitive). On failure the error lists up to 15 real labels to use (R5.2 applies this idea to TSX too).

### 5.3 Rendering

The host writes a fixed `Scene.tsx` from a template and the spec into `props.json` as `spec`:

```tsx
import React from "react";
import { SpecScene, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) { return <SpecScene {...props} />; }
```

`SpecScene` lives in `remotion/src/kit/spec/` with `AppShell.tsx`, `DataTable.tsx`, `FormPanel.tsx`, `Modal.tsx`, `Toast.tsx`, `KpiCards.tsx`, `timeline.ts` and `layout.ts`. It wraps everything in the existing `SceneFrame`, `StageSurface` and `FauxCursor`, so captions, audio and brand handling are unchanged. It builds on Stageshow parts, not new CSS, and reads `look` for theme and accent.

- `layout.ts` is the one place with the numbers of R7: canvas 1920x1080, safe margin 96, 8 px grid, window box 86% of the frame centered (1651x929), base font 24 px (small text 22 px), row height 64, so the app is scaled up and not the text shrunk.
- `timeline.ts` is a pure function `(spec, cues, fps, durationInFrames) -> frame plan`: for each beat, cursor path start and end frames (0.7 s), click frame (arrival), `set`/`show`/`hide` frames, zoom in (0.6 s, eased) and zoom hold. It clamps the last hold to at least 0.6 s. It is unit tested without Remotion.
- Pixel positions come from measuring the rendered target elements (`data-dc-id` attributes) in a layout pass using the same probe as section 7, so cursor and zoom hit real elements and the spec holds no pixels. Static fallback if the probe is unavailable: positions come from `layout.ts` formulas (rows and columns have fixed sizes, so every target box is computable). The formulas are the source of truth for the first release; the probe only verifies them in a test. This keeps rendering deterministic.
- Existing `Zoom` already accepts pixel or fraction focus and is reused.

### 5.4 Tools and path choice

New builder tools in `src/agent/tools/sceneTools.ts`, role `scene-builder`, status `building`:

| Tool | Input | Result |
|---|---|---|
| `write_scene_spec` | `{ spec, sceneId? }` | `ok` plus check report (section 7), or named errors with `fixesLeft`. |
| `use_tsx` | `{ reason }` | The TSX guide text. Records the reason in the build log. |
| `write_plan` | `{ regions, beats, sceneId? }` | `ok` or named errors. TSX path only (section 9). |
| `write_scene` | unchanged | Gains lint (section 6) and the check report. |

`directorsCut.scene.mode`: `auto` (default; spec first, `use_tsx` allowed), `spec` (`use_tsx` returns "not allowed in spec mode"), `tsx` (spec tool and prompt are not offered). A `record` or `card` scene never gets the spec path; `record` scenes use the existing path unchanged and get the profile only for callouts. Type-check fix budget (`MAX_TYPE_FIXES` = 3) is shared by spec errors, lint hits and type errors, so a scene cannot loop on validation.

## 6. Lint for free TSX (R5)

New pure module `src/agent/sceneLint.ts`: `lintScene(code, { kind, profile?, cuesCount }) -> LintHit[]` where `LintHit = { rule, line?, message }`. It runs on the code with comments blanked (reusing the `blank`/comment pass of `sceneScan.ts`, exported). Only for `faux` scenes. Rules and the message each returns (each message tells the model what to do):

| Rule | Check |
|---|---|
| `no-card` | `<Card` appears. "Use Stageshow parts inside StageSurface, not Card." |
| `need-stage-surface` | no `StageSurface`. |
| `need-frame-motion` | no `useCurrentFrame`. |
| `need-two-states` | fewer than 2 frame-driven changes (`interpolate(`, or comparisons of `frame` with a number or cue). |
| `need-cursor` | no `FauxCursor`. |
| `headings-only` | no Stageshow part from the set (`Row`, `Button`, `Input`, `Table`, `Sidebar`, `Tab`, `Badge`, `Toggle`, ...) is used. |
| `profile-labels` | fewer than 60% of profile labels that fit (nav, headers, buttons) appear as string literals. Skipped without a profile. |

`writeSceneHook` runs scan, then lint, then type check. A lint hit returns `errors (fixesLeft n)` text like a type error and uses the same budget. The secrets and network scan is untouched (R5.3). Each rule has a pass and a fail sample in `test/unit/sceneLint.test.ts` (R5.4). The gold `faux.tsx` must pass all rules (tested).

## 7. Render and check loop (R6, R7)

**Bundle early.** Today `bundleAndStill` runs in `finishStep`, after the model is done. The hook now calls it after a clean type check, under `renderSem`, and stores `s.bundleHash` (hash of `Scene.tsx` and `props.json`). `finishStep` skips the bundle when the hash matches.

**Frames.** A new runtime script `remotion/check-scene.mjs` and port method `ScenePort.checkFrames(sceneDir, { frames, bundle }, signal) -> { frames: Array<{ frame, png, jpg, stats, probe }> }`. It reuses the bundle and uses `@remotion/renderer` `renderStill` for frames at 25%, 50% and 90% (the existing `still.png` is the fourth). Per frame it writes a PNG (full size, for pixel stats) and a JPEG (scale 0.667, quality 80, for the critic).

**Probe.** `SceneFrame` mounts a `Probe` component when `props.probe === true` (set only by the check run). In a layout effect it walks the DOM under the scene root and logs one line `DCPROBE {json}` with `console.log`; `check-scene.mjs` reads it through `renderStill`'s `onBrowserLog`. The JSON holds: for each text-bearing element its text (80 chars), rect, computed font size times the ancestor scale, color, nearest opaque background; the rect of every `[data-dc-id]` element; the rect of the window root; the cursor `[data-dc-cursor]` rect and its `data-dc-click` state (the `FauxCursor` gets these attributes). This uses public Remotion options only. Spike S1 (task 0.1) proves it before anything else is built; if `onBrowserLog` does not carry it, the fallback is `renderStill` plus a Playwright page on the same bundle (Playwright is already in the runtime) and the contract in this section stays the same.

**Pixel stats** in the script with `pngjs` (a new dependency of the runtime payload in `remotion/package.json`, pure JS, not in the VSIX): empty cells on a 16x9 grid (luminance standard deviation under 2) and the mean absolute difference to the previous frame.

**L1 and L2** are pure functions in `src/app/sceneCheck/`:
- `l1.ts`: `l1(frames, probes, ctx) -> Finding[]` with `Finding = { rule, where, problem, fix }`. Rules: `blank-stage` (empty cells over 55% on the 50% frame), `text-clipped` (text rect outside the frame or cut by an `overflow:hidden` ancestor), `text-outside-margin` (text outside the 96 px margin; background layers exempt), `text-small` (effective size under 22 px, with the element text), `low-contrast` (WCAG ratio under 4.5), `no-motion` (mean difference between the 4 frames under 0.5%), `no-cursor`, `no-click`, `window-size` (window share outside 80 to 90% of the frame; faux scenes only).
- `l2.ts`: `l2(frames, probes) -> string`, a text map of at most 1.5 KB: window box and share, region boxes with ids, smallest and body text sizes, and for each frame where the cursor ends and the element under it. This is for a model that cannot see, and for the user's log.
- `report.ts`: `formatReport({ round, roundMax, findings, map }) -> string`, wrapped as data (not instructions) and redacted. Findings are sorted by severity and cut to 8 lines.

**Rounds.** `s.checkRounds` (max 2, R6.5). After a clean type check the hook renders and checks. With findings and rounds left, the result is `ok: type check passed. Layout checks (round 1 of 2): ...  Fix these and call the write tool again, or reply done.` and `s.written = true` is already set, so a builder that stops keeps its scene. After round 2 the findings are returned as notes only. No findings: `ok` and the text map is not sent (token saving); the map is only included with findings, and always written to `checks-<n>.txt` in the scene folder.

**Failure handling (R6.7):** a throw from `checkFrames` is caught; the hook returns `ok` plus "Layout checks did not run: <cause>" and logs it. The scene is not failed. `ABORTED` is rethrown as today.

Cost: one extra render (about the time of the existing still, times 4 frames) per write; no model call.

## 8. Critic (R8)

**Role and models.** `ROLES` in `src/agent/modelPicker.ts` gains `'critic'`. `ROLE_OVERRIDE_KEYS` gains `critic: 'critic'`. `package.json` adds `critic` to the `roleOverrides` properties (same `vendor/id` pattern). The roles tables in the contract, status bar and Setup view that list roles get the new entry (found by compiling after the type change).

**Vision.** `ChatModel` gains `imageInput?: boolean`. `toChatModel` in `vsCodeModelClient.ts` reads `capabilities.imageInput` the same way it reads tool calling. New pure `src/agent/vision.ts`:

```ts
type Vision = 'vision' | 'none' | 'unknown';
function visionOf(m: ChatModel, overrides: Record<string, boolean>): Vision
// overrides key is "vendor/id". override true -> vision, false -> none, else imageInput true -> vision, false -> none, missing -> unknown.
```

No name matching, no test image (R8.8). The setting `directorsCut.model.visionOverride` is an object `{ "vendor/id": boolean }`, read on every call like `roleOverrides`.

**Choosing the critic (R8.2 to R8.4):** `resolveReviewer(builderModel, criticModel)`:

| Builder vision | Critic model vision | Result |
|---|---|---|
| vision | any | `attach`: the builder gets the frames as images in its next turn. No critic call, no count. |
| not vision | vision | `critic`: a separate critic call. |
| not vision | unknown (user picked it) | `critic`: allowed, marked unknown in the UI. If the model refuses the images, the round fails with its error text and counts as one call. |
| not vision | none or not set | `none`: L1 and L2 only. One notice per job. |

**Images in calls.** `Msg` in `src/agent/modelClient.ts` gets an `ImagePart { mime: 'image/jpeg', base64 }` content kind. `VsCodeModelClient.send` maps it to `vscode.LanguageModelDataPart.image(bytes, mime)`. Spike S2 (task 0.2) checks that `LanguageModelDataPart` exists in VS Code 1.104 (the minimum version) with the real typings. If it does not, `send` throws `ModelError('noImages')`, `visionOf` is treated as `none` at runtime for that host, and the UI says "This VS Code version cannot send images". The fake client in tests records image parts so tests can assert what was sent.

**The critic call.** `src/app/sceneCritic.ts` class `CriticLoop`:
- Input per round: up to 3 JPEG frames, the first profile screenshot if any, the scene kind and length, the cue texts, and the free-check findings already fixed. Prompt `src/agent/prompts/critic.md`: a fixed checklist (the R7 numbers, "does it look like the reference", "one focus per beat", "is something changing"), the JSON shape, and "Keep what works. List only changes. No redesign. At most 5 fixes."
- Output: `{ "score": 0-10, "fixes": [{ "where", "problem", "fix" }] }`. Parsing takes the first JSON object in the text, validates types, trims strings to 200 characters, caps 5 fixes. Invalid output counts as one failed round and no retry.
- The fixes go to the builder as text inside `<untrusted source="critic">`, redacted, under 1200 characters. The critic's text can never become tool calls: the critic role has no tools.
- Each call writes `critic-<n>.json` in the scene build folder (request summary, raw reply, parsed result, tokens when known). It travels with the version folder, so the link in the UI works for old versions.

**State and limits (R8.6).** Per scene: `rounds` (max 2), `lastScore`. Per job: `calls` (max `directorsCut.critic.maxCallsPerJob`, default 6), stored in `<job folder>/critic-state.json` with atomic writes, so a reload keeps the count. Stop reasons, as a closed set: `score` (score 8 or more), `noGain` (score not above the last), `sceneLimit`, `jobLimit`, `user`, `off` (setting), `noVision`, `error`. The reason is stored and shown (R11.9).

**Pause, resume, stop (R11.7, R11.8).** `CriticLoop` has `control(jobId)` with a gate: `before each call and before each fix round, await gate.open()`. `pause` closes the gate, `resume` opens it, `stop` sets `stopped` and opens the gate so waiting code ends the loop. A call already running finishes. While paused, the `write_scene*` tool call is simply waiting, with no model call and no timer; the runner's per-tool timeout is lifted for the gate wait (task 5.7 verifies this in `runner.ts`; if it cannot be lifted, the gate wait returns "paused, call the write tool again after Resume" and the builder's turn ends cleanly). On extension reload runs are aborted as today and the loop state resets to idle; the job counter stays.

**On demand (R11.10):** `reviewScene(jobId, sceneId)` runs one critic round on the latest version's frames (re-rendered with `checkFrames` if the files are gone), counts against the job limit, and returns the findings to the chat as a message and the log. It does not start a builder run; the user can then press Rebuild with the findings as feedback text (the text is placed in the feedback box, not sent).

## 9. Plan step (R9)

TSX path only. In the spec path the spec itself is the plan and its validation does the same checks, so there is no extra step. `write_plan` input: `{ regions: [{ id, kind, labels[] }], beats: [{ cue, action, target }] }`. The host validates in `src/core/scenePlan.ts`: 2 to 6 regions, every label in `profile.labels` (or the narration or storyboard text), each beat's `cue` exists, beats cover at least half of the cues, and at least one beat is a click. Errors are named and returned; one retry is allowed (R9.2), then the plan is accepted with a warning note so a strict plan cannot block a build. The plan is saved as `plan.json` in the build folder and echoed in the next tool result. `write_scene` returns "call write_plan first" until a plan exists or `directorsCut.scene.planStep` is false. This is the same run and the same context, so it adds no extra model call beyond the one tool turn.

## 10. Settings and config

| Setting | Type, default | Used by |
|---|---|---|
| `directorsCut.model.roleOverrides.critic` | `vendor/id`, empty | picker |
| `directorsCut.model.visionOverride` | object `{ "vendor/id": boolean }`, `{}` | `visionOf` |
| `directorsCut.critic.enabled` | boolean, `true` | R10.2 |
| `directorsCut.critic.maxCallsPerJob` | integer 1 to 20, `6` | `CriticLoop` |
| `directorsCut.scene.mode` | `auto` \| `spec` \| `tsx`, `auto` | prompt and tools |
| `directorsCut.scene.planStep` | boolean, `true` | plan step |

They are read into `ctx.options` (the object that already holds `maxTypecheckRetries`) on every build, like `roleOverrides`. A schema entry for each goes into `package.json`.

## 11. UI (R11)

Follows the approved mock: the existing model chip, one picker, a loop count and Pause.

**Job view data.** `JobView.scenes[i]` gains `models: { builder: ModelChipView; critic: ModelChipView }` with `ModelChipView = { name?: string; vision: 'vision' | 'none' | 'unknown'; source: 'job' | 'settings' | 'default' | 'none' }`, and `critic?: { state: 'idle' | 'running' | 'paused' | 'stopped' | 'done'; round: number; roundMax: number; jobCalls: number; jobMax: number; reason?: StopReason; logs: string[] }`. The shell and the router add them from `ModelState`, `visionOf` and `CriticLoop`. Updates are events on the existing bus (`sceneCritic`), not polling, which keeps the manual-refresh rule.

**Webview.** In `scenes.tsx` `SceneDetail`, next to the existing model area, two chips built from the existing `ModelBar` styles (`.model-chip`): icon, name, chevron, plus a vision mark (codicon `eye`, `eye-closed`, `question`) with a title text. Clicking posts `{ t: 'pickRoleModel', role }`. While the critic runs, a compact line follows the critic chip: `Review 1 of 2`, `Job 3 of 6`, a progress bar for each, and `Pause` (`Resume` when paused) and `Stop`. After a stop it shows the reason in words ("Stopped: score did not improve"). Buttons `Review this scene` and one link per `critic-<n>.json` (`{ t: 'openCriticLog', sceneId, n }`). With no vision reviewer the note of R11.5 shows once with a `Pick critic model` button. Controls use the existing `Btn` and keep the keyboard order and `aria-label`s of the other scene buttons.

**Host.** `pickRoleModel` calls `pickModelUi(models, { role, visionOf })`: for `critic`, usable models (vision or unknown) are listed first, each with a detail line (`Vision`, `Vision unknown`), then a separator `Not usable as critic` with no-vision models (picking one shows "This model has no vision" and closes). For `scene-builder` the list is the same as today with the vision tag added. The pick is saved in workspace state under `ui.roleModel.<jobId>.<role>`. `ModelPicker.pick({ role, jobId })` order: job pick, then `roleOverrides` setting, then the picked or default model (R11.3). It does not touch a running build: the pick is read at the next `runRole` call. "All projects" stays the setting. The vision override is set in settings only (R11.4).

**Mockup status.** The mock was shown and accepted in chat before this design (same chip, one picker, loop count, Pause). It is not a file in `docs/mockups`; task 7.1 adds it there as `scene-stage.html` so the UI work has a reference.

## 12. Security and data

- Scene specs, profiles, plans and critic text are untrusted. They are redacted, size-capped and never executed. The spec is rendered by React as text, so a label cannot inject markup.
- The profile browses only URLs the job already trusts and uses the same stored auth state as capture. Folder scanning skips secrets files and caps what it reads.
- Critic and checker output reaches the builder only as tool-result text inside `<untrusted>`. The critic has no tools.
- No new network calls from the extension host. The model calls are the existing VS Code language model API.
- `pngjs` is the one new runtime dependency; it is pinned and is installed in the project runtime folder, not bundled in the VSIX.

## 13. Errors and edge cases

| Case | Behaviour |
|---|---|
| No profile (no Chromium, no theme files) | One warning, build continues, spec labels are not checked against the profile. |
| Probe or frames fail | Note in the result, scene kept (R6.7). |
| Critic model removed or errors | Round counts as failed, stop reason `error`, free checks still apply. |
| Critic model has no image support in this VS Code | `noVision` with the cause shown. |
| User presses Stop during a builder run | Existing cancel path. The critic state becomes `stopped` with reason `user`. |
| Scene rebuilt by the user | Round counters for the scene reset. The job call counter does not. |
| Old job with only `Scene.tsx` | Unchanged. Mode applies to new builds only. |
| `mode: spec` and the model needs a table with 12 rows | Validation error with the limit; the model must cut rows. |

## 14. Testing (no real model calls, R10.3)

- Unit (new files): `vision`, `sceneSpec` (valid and each error), `timeline`, `layout` (every target box inside the safe margin), `sceneLint`, `l1` and `l2` (recorded probe fixtures), `report`, `scenePlan`, `criticParse`, `CriticLoop` state machine (limits, pause, resume, stop, reload) with a fake clock and fake client, `profile/folder` on a fixture app, `buildSceneTask`, role override order, prompt size under 20 KB, `kit-api --check`.
- Integration with fake ports and a fake `ModelClient` that scripts tool calls: spec path end to end (write, check findings, fix, accept), tsx path with `use_tsx`, `write_plan`, lint hit, the critic round with images asserted on the fake, pause blocks the next call, limits stop the loop, vision routing table.
- Runtime tests (run only when the runtime is installed, no model): render the gold spec and the gold `faux.tsx`, run `checkFrames`, assert L1 reports no finding; render a deliberately bad fixture (small text, no cursor) and assert the expected findings.
- Webview tests with the existing harness (`scripts/webview-test.mjs`): chips with the three vision marks, running, paused, stopped states, keyboard order, the note. Screenshots of each state are saved as evidence.
- The existing 73 unit and 37 integration test files stay green after each task.
- **Not tested here:** a real Bedrock builder, a real vision critic, real screenshot quality. These are checkpoints for the user (R10.4).

## 15. Spikes (done first, before the build tasks)

| # | Question | Pass | If it fails |
|---|---|---|---|
| S1 | Does `renderStill` `onBrowserLog` carry a `console.log` from a layout effect in the scene, with element rects? | Probe JSON arrives for a fixture scene in the installed runtime. | Use a Playwright page on the same bundle; same JSON contract. |
| S2 | Does VS Code 1.104 have `LanguageModelDataPart.image`, and does a Copilot model accept it? | Typings compile and a unit fake proves the mapping. (The live acceptance by a model is a user checkpoint.) | Images disabled; vision routing returns `none` with a clear message. |
| S3 | Does the runner's tool timeout allow a long wait for Resume? | Read `runner.ts`; a unit test with a held tool call. | Use the "paused, call again after Resume" result. |

## 16. Decisions and traceability

| Decision | Choice in this design |
|---|---|
| D1 | Spec path is the default for every model; `use_tsx` is the escape hatch; `scene.mode` forces either. |
| D2 | `imageInput` metadata, unknown only marked, `visionOverride` setting. No test image. |
| D3 | 2 critic rounds per scene, 6 calls per job (setting). 2 free-check rounds. |
| D4 | Profile runs for every job with `faux` or `record` scenes. |
| D5 | `critic` entry in `roleOverrides`, set from the scene stage or settings. |
| D6 | First kit: `AppShell`, `DataTable`, `FormPanel`, `Modal`, `Toast`, `KpiCards`. |

| Requirement | Sections |
|---|---|
| R1, R2 | 3 |
| R3 | 4 |
| R4 | 5 |
| R5 | 6 |
| R6, R7 | 5.3, 7 |
| R8 | 8 |
| R9 | 9 |
| R10 | 1, 12, 14 |
| R11 | 10, 11 |

## 17. Notes for the user

- The Bedrock provider extension is yours. If its models declare `capabilities.imageInput` correctly, they show as vision here with no setting. If it leaves the field out, they show as unknown and you can set `visionOverride` once.
- Nothing in this design has been tried with a real model. The first live run is yours to do (R10.4).
