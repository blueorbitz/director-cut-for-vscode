# Handover: spec for high-quality faux scenes with weaker models

Written 2026-12-19. Repo: `C:\Users\PakWai\Documents\JsWorkspace\director-cut-vsc` (branch main, last commit f923320).
Goal of the new session: write a spec (requirements, design, tasks) in `.kiro/specs/scene-quality/`, then implement it. Follow the user's workflow rules at the end.

## 1. Goal

A weaker model (including one with no vision) must build `faux` scenes that copy the original app closely and look like a professional product video. Today weak models produce slides, generic dashboards, blank stages or tiny text.

Success looks like:
- A faux scene shows the real app's layout, labels, colors and fonts, with data in the same shape.
- The app fills 80 to 90% of the 1920x1080 frame. Text is readable. One clear focus per beat.
- Cursor, clicks and zoom hit real elements. Something changes on screen.
- This works with a no-vision builder. A vision critic is optional and improves it.
- Low token use. The user has little Bedrock credit. Prefer free code steps over model calls.

## 2. Review of the current implementation

Files read: `src/agent/prompts/{scene-builder,kit-api,director}.md`, `src/agent/prompts/index.ts`, `skills/scene-builder/SKILL.md`, `src/app/sceneBuild.ts`, `src/agent/tools/sceneTools.ts`, `src/agent/contextBuilder.ts`, `src/agent/sceneScan.ts`. Nothing was rendered or run.

| # | Finding | Where |
|---|---|---|
| 1 | `write_scene` only type-checks. The model never sees its own picture. `bundleAndStill` runs after the model is done. | `sceneBuild.ts` writeSceneHook, build tail |
| 2 | The app's look is never extracted. `analyze_project` and `explore_url` return no colors, fonts, spacing or layout. The builder gets 12 file reads (`SCENE_READ_BUDGET`) and must guess. | `tools/analyzeProject.ts`, `exploreUrl.ts` |
| 3 | Prompt is about 60 KB: `kit-api.md` 32 KB, stageshow skill 19 KB, scene-builder skill 7 KB. `kit-api.md` repeats each props type two or three times and expands `Bezier` and `brandMarks` in full. | `prompts/index.ts` rolePromptFor |
| 4 | Contradiction: the skill says "do not use Stage, Act", but `Act` is in the generated API list. | `skills/scene-builder`, `kit-api.md` |
| 5 | No gold example. Only a skeleton. | skill |
| 6 | The task text has no narration or cue times. The voice step runs first, but the builder must guess timing. | `codeStep` task |
| 7 | The builder writes free TSX. The "under 200 lines" tip appears only in the nudge. Output limit is 16k tokens. | `codeStep`, `MAX_SCENE_BYTES` |
| 8 | No numeric layout rules (safe margin, text size, window share, zoom, timing). | skill |
| 9 | Only type errors trigger a fix. A scene can type-check and still be a slide or blank. | `sceneScan.ts` checks secrets and network only |

## 3. Proposed design (user has not approved details; confirm in the spec)

### 3.1 Spec-driven faux scenes (largest change)
The model writes JSON. Code renders it. Free TSX stays as an escape hatch for strong models.

```json
{ "shell": {"kind":"sidebar-app","nav":["Projects","Jobs"],"active":"Jobs"},
  "regions": [{"id":"tbl","kind":"table","cols":["Name","Status"],"rows":"data.rows"}],
  "beats": [{"cue":0,"cursor":"btn-run","click":true},
            {"cue":1,"set":{"tbl.row2.status":"Done"},"zoom":"tbl"}] }
```
- New kit parts: `AppShell`, `DataTable`, `FormPanel`, `Modal`, `Toast`, `KpiCards`, `Chat`, `Terminal`, `Editor`, each following the layout rules in 3.4.
- Cursor and zoom target element ids. The renderer computes pixels.
- Validate with a schema (zod is fine if already present; check). Errors name the field.
- New tool or an extra `spec` argument on `write_scene`. Decide in design.

### 3.2 App profile extractor (no model call)
- URL: Playwright screenshot, computed colors, fonts, radii, spacing, DOM regions (sidebar, header, table), real labels.
- Local folder: Tailwind config, CSS variables, theme files, route and page titles.
- Output: `reference/app-profile.json` and `reference/*.png` in the job folder. Put the profile in the builder's task text. Attach screenshots when the builder has vision.

### 3.3 Feedback loop (works with no-vision builder)
```
Builder -> write_scene -> type check -> render still + frames at 25/50/90%
  -> L1 code checks (free) -> L2 text map (free) -> L3 critic (vision, optional)
  -> findings as text in the write_scene result -> Builder fixes -> max 2 rounds
```
- L1: blank area, text clipped or outside the 96 px margin, text under 22 px, low contrast, frames too alike (nothing moves), no cursor, no click.
- L2: headless Chromium DOM dump as text: window box and share of frame, region boxes, text sizes, where the cursor ends and what element is there.
- L3: new role `critic`, setting `directorsCut.model.critic`. Gets stills, the reference screenshot and a fixed checklist. Must return JSON `{"score":n,"fixes":[{"where","problem","fix"}]}`. Prompt includes "keep what works; list only changes; no redesign".
- Routing: builder has vision, so skip the critic and attach the still. Only critic has vision, so use L3. No vision anywhere, so L1 and L2 only, and tell the user once.
- Limits: 2 critic rounds per scene. Stop at score 8 or more, or when the score does not improve. Log `critic-<n>.json` next to the scene.

### 3.4 Layout rules (put in the skill and in the kit defaults)
- Canvas 1920x1080, safe margin 96 px, 8 px grid.
- App window fills 80 to 90% of the frame.
- Body text at least 24 px after scaling. Scale the app up, do not shrink the text.
- One focus per beat. Zoom 1.1 to 1.4, eased. Hold 0.6 s on the result.
- Cursor moves 0.5 to 0.9 s. A click happens after it arrives.
- Light or dark follows the real app. At most 2 accent colors. One shadow, radius and border recipe.

### 3.5 Prompt and context changes
- Generate `kit-api.md` as one line per component. No duplicate `*Props` types. Name long unions. Remove `Act`, `Stage` and timer-based parts. Target prompt about 15 KB. Edit `scripts/kit-api.mjs`, not the md.
- Add two gold examples under 120 lines each: one faux, one record.
- Inject narration, cue times, brand and `look` into the task text.
- Add a plan step before code: the model writes a short screen plan (regions, real labels from the profile, beats mapped to cue times). Code validates it. Then the build step uses it.

### 3.6 Lint rules in `sceneScan`
Reject `Card` in a faux scene. Require `StageSurface`, `useCurrentFrame` and at least two states. Require at least 60% of profile labels in the code. Reject lists built only from headings. Reject a scene with no cursor.

## 4. Suggested order of tasks
1. Prompt diet and consistency: regenerate kit API, remove contradictions, inject cues and narration, add gold examples, add layout rules. (Quick, safe.)
2. Lint rules in `sceneScan` with tests.
3. App profile extractor (URL and local) with tests and a fixture app.
4. Render still and frames after `write_scene`, L1 checks, L2 text map, return as tool result, 2 extra fix rounds.
5. Critic role: model picker, setting, vision detection, prompt, JSON schema, logging, routing.
6. Spec-driven faux kit: schema, components, renderer, tool, builder prompt, tests.
7. Plan-before-build step.
8. Docs, README, VSIX rebuild.

## 5. Constraints and context

- VS Code extension (TypeScript only). Remotion runtime lives in `.director-cut/runtime` in the user's project. Kit source: `remotion/src/kit`, Stageshow: `remotion/src/stageshow`. Skills: `skills/*`. Role prompts: `src/agent/prompts`.
- VS Code model API has no system role: the role prompt goes first in the user message (`contextBuilder.ts`). Scene builder gets 16k output tokens (Bedrock default of 4096 cut tool calls).
- Zoom accepts pixel or fraction focus (commit 272f9ae). Keep it.
- Builder cannot read the kit in the user's project, so the API reference is bundled.
- Secrets: scene code and `data` must never hold real names, emails, keys. Keep the scan.
- Tests today: 73 unit files, 37 integration. Keep them green.
- Nothing in this extension has been tried with a real Bedrock model. Do not claim it works with real models.

## 6. User's workflow rules (follow them)

- Spec in phases: requirements, design, tasks. Stop for approval after each. Commit each phase separately, then one commit per task. Use a feature branch.
- User picks among suggested options and likes tight scope. Put open questions first.
- Low token budget: verify fixes without model calls where possible (local re-renders, fixtures, fake model client). Test the critic and the builder with fake clients.
- Show mockups before UI work. This spec has little UI: a setting for the critic model, a note when no vision model is set, and the critic log link in the scene view.
- Faux scenes must copy the real app's look. Use real screenshots as reference (look under `demo/` and `docs/demo` first).
- On Windows PowerShell: write UTF-8 without BOM, check for broken characters, prefer file tools or a small script over chained `Replace`. If the host blocks a long chained command, split it and use the file tools.
- Stop only at checkpoints that need the user's accounts or real models: a live Bedrock run, a real vision critic, a sign-in.

## 7. Open questions for the spec session

1. Do spec-driven scenes replace free TSX for faux, or sit beside it? (Suggested: beside, and make the spec path the default for weak models.)
2. Which Bedrock or Copilot models count as vision? Detect from model metadata or from a setting?
3. Max critic spend per scene and per job?
4. Should the profile extractor also run on `record` scenes (for callout placement)?
5. Is a new `critic` setting enough, or should the critic reuse the chat model?
6. Which components ship in the first kit release? (Suggested: `AppShell`, `DataTable`, `FormPanel`, `Modal`, `Toast`, `KpiCards`.)
