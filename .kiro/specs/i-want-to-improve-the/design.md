# Design: Critic feedback, livelier scenes, Stageshow cards

Status: DRAFT for review. Phase 2 of 3 (requirements approved, tasks next).
Traces to `requirements.md` (R1 to R9, decisions Q1 to Q5, all answered as recommended).
Code read: `src/app/sceneBuild.ts`, `src/app/jobService.ts` (`feedback`, `queueScene`), `src/shared/protocol.ts`, `webview/src/components/scenes.tsx` (`SceneDetail`, feedback box), `remotion/capture.mjs` (events), `remotion/src/kit/*`, `remotion/src/stageshow/kit/*`, `skills/scene-builder/SKILL.md`, and the scene-quality design (`.kiro/specs/here-is-the-handover-doc/design.md`, sections 3 to 11). Nothing here was run against a real model.

## 1. Relation to the scene-quality spec

This spec adds to `here-is-the-handover-doc`. It needs these parts of it and does not rebuild them:

| Part from scene-quality | Used here for |
|---|---|
| `critic` role and `visionOf` (design 8) | Review model choice, text-only mode |
| `CriticLoop`, `critic-<n>.json`, job call counter (design 8) | One round per Review, limits |
| `checkFrames`, probe, L1, L2, `checks-<n>.txt` (design 7) | Critic input, no-vision builder map |
| `buildSceneTask`, profile, lint module `sceneLint.ts` (design 3, 4, 6) | Task text, new lint rules |
| Spec path `write_scene_spec`, `SpecScene` (design 5) | Live details by default for faux scenes |
| Scene stage model chips and loop controls (design 11) | Placement of the new button |

Tasks for this spec come after those parts exist. The record presets (R7) and card layouts (R8) need only the kit and the lint, so they can be built first.

One change to the scene-quality design: its design 8 runs the critic only as an automatic loop (plus an on-demand "Review this scene" that puts text in the chat). Here the on-demand Review becomes the default way and fills the Feedback box. The automatic loop stays, behind `directorsCut.critic.autoLoop` (default false). Both call the same single-round function, so there is one critic path.

## 2. Overview

```
Scene view
  [Review with AI] --reviewScene--> ReviewService.run(job, scene)
                                       |  1 critic round (shared with CriticLoop)
                                       v
                          Review {score, summary, fixes[]}  --> critic-<n>.json
                                       |
                         measurable-fix check (code)  --> drop vague fixes
                                       |
                    mode "fill": draft text --> Feedback box (user edits) --> [Send] --> existing feedback flow
                    mode "auto": text --> queueScene('feedback', source 'critic') --> builder  (autoLoop only)

Builder side (all models)
  task text: narration, cues, profile, feedback, layout map of the shown version (L2)    R5.5
  faux: live details by default (Caret, Skeleton, Stagger, Press, ToastIn, sample data)   R6
  record: events normalized to frame pixels -> Camera presets + AutoCamera director       R7
  card: CardStage + TitleCard / StatCard / ListCard / QuoteCard                          R8
```

## 3. Review with AI (R1, R3, R4)

### 3.1 Host service

New `src/app/sceneReview.ts`, class `ReviewService` (constructed in `appContext.ts` next to `SceneBuilder`, takes `ctx`, `CriticLoop`, `ScenePort`).

```ts
interface ReviewResult {
  n: number;                    // critic-<n>.json index
  mode: 'vision' | 'text';      // text = the critic did not see the picture
  score: number | null;         // null in text mode
  summary: string;              // one line, at most 160 chars
  fixes: Fix[];                 // measurable ones first, vague ones kept for the log
  draft: string;                // text for the Feedback box
  stop?: StopReason;            // set when the job limit blocks a call
}
async run(jobId, sceneId, signal, opts: { source: 'user' | 'auto' }): Promise<ReviewResult>
```

Steps in `run`:

1. Read the job and the shown version (`SceneView.shown`). Fail with a named error when the scene has no built version.
2. Check the job call count against `maxCallsPerJob` (R1.7). Over the limit: throw `ReviewError('jobLimit')`, shown as "Job limit of N reviews reached. Raise directorsCut.critic.maxCallsPerJob."
3. Resolve the reviewer with `resolveReviewer(builder, critic)` from scene-quality design 8, but with different results for this path:

| Critic model state | Result |
|---|---|
| set, vision | vision round (R4.2) |
| set, unknown | vision round plus note "images may be ignored" (R4.4) |
| set, no vision | text-only round (R4.5). The Review button is not blocked |
| not set, builder has vision | vision round with the builder model |
| not set, builder has none or unknown | `ReviewError('noCritic')`: "Pick a critic model with the chip." |

R4.3 says a no-vision critic is refused. R4.5 says text-only works for a model with no vision at all. These read together as: a model marked "no vision" is not offered as the `critic` pick in the picker (scene-quality R8.9), so the refusal happens at the picker. A no-vision model reaches this code only through the builder fallback or a stale pick, and then the round runs as text-only and the result says so. The design keeps both rules, and the design check (task) covers a stale pick.

4. Get frames: reuse files from `scenes/<id>/v<N>/check/` if present, else `ScenePort.checkFrames` (scene-quality 7). Vision mode sends up to 3 JPEGs (25, 50, 90%), the first profile screenshot, the Check report and the narration. Text mode sends the Check report, the `checks-<n>.txt` L2 map, the narration and the scene source (`Scene.tsx` or `spec.json`, cut to 12 KB with a marker).
5. Call the model (role `critic`, no tools, `maxOutputTokens` 1500). Parse the first JSON object (scene-quality 8 parser, extended with the fields in 3.3).
6. Run `measurable(fix)` on each fix (section 4), build the draft (3.2), write `critic-<n>.json`, bump the job counter, emit the `review` event, and return.

The call uses `ctx.options` as copied when the job started, like other runs. The signal comes from a per-scene `AbortController` held in `ReviewService.active: Map<string, AbortController>`; Stop (R1.5) aborts it and `run` throws `ABORTED`, which the caller turns into "no feedback written". A Review does not take the builder's `renderSem` slot when it only reads existing frames; it does when it must re-render them.

### 3.2 The draft text (R3.1)

`composeDraft(fixes: Fix[]): string` is pure and unit tested. One line per kept fix, at most 6, most visible first:

```
- <where>: <problem>. Change <now> to <target>. (<how>)
```

Example: `- Page title (h1): too small to read. Change 18px to 40px bold. (set fontSize in the header Text)`.
The `(how)` part is left out when empty. No score or summary goes in the box: they show above it (R3.2). The draft contains no instruction to the builder beyond the lines, because `buildSceneTask` already wraps feedback with "Change only what it asks".

### 3.3 Critic output shape (R5.1)

```ts
interface Fix {
  where: string;      // element id, label text, or region name ("tbl.row2", "Save button", "header")
  problem: string;    // what is wrong, 160 chars
  now?: string;       // current value ("18px", "#cccccc on #ffffff", "left 40px")
  target: string;     // wanted value ("40px", "#1f2937", "centered, top 120px")
  how?: string;       // component or prop to change
  vague?: boolean;    // set by host
}
interface CriticAnswer { score: number; summary: string; fixes: Fix[]; seen?: boolean }
```

The scene-quality shape `{where, problem, fix}` is replaced by `{where, problem, now, target, how}`; `fix` is accepted as an alias for `target` when the model still sends it, so an old log or a partial answer still parses. Strings are trimmed to 200 characters.

### 3.4 Feedback box in the webview (R1.3, R1.4, R1.5, R3)

Protocol additions in `src/shared/protocol.ts`:

| Direction | Message |
|---|---|
| view to host | `{ t: 'reviewScene', sceneId }`, `{ t: 'cancelReview', sceneId }`, `{ t: 'reviewApplied', sceneId, n }`, `{ t: 'copyCriticPrompt', sceneId, n }` |
| host to view | `SceneView.review?: { state: 'idle' \| 'running' \| 'ready' \| 'failed'; n?: number; score?: number \| null; summary?: string; draft?: string; error?: string; mode?: 'vision' \| 'text'; notes?: string[] }` |

`parseViewToHost` gains the four cases with `needStr` limits. `panelRouter.ts` maps `reviewScene` to `api.reviewScene`, adds it to `NEEDS_MODEL` and to the `TRUST_FEATURES.build` feature, and adds the three scene messages to `SCENE_MESSAGES`.

In `SceneDetail` (`scenes.tsx`), above the existing textarea:

- Button `Review with AI` (`Btn`, codicon `sparkle`) next to the existing Send button. While `review.state === 'running'` it reads `Reviewing...` and a `Stop` button shows.
- When `state === 'ready'`: a line `Score 6 of 10. <summary>` (omitted in text mode, which shows "The critic did not see the picture"), and the draft applies once:
  - Box empty: the draft is set and the box focused.
  - Box has text: no write. An inline row shows `[Replace] [Add to end] [Discard]` (R1.3). No modal, no silent overwrite.
  - After any of the three, the view posts `reviewApplied` so a reload does not apply it again. The host then clears `draft` (the log keeps it).
- When `state === 'failed'`: one line with `error`, box untouched (R1.6).
- A `Critic log` link per `critic-<n>.json` and, on the log view, `Copy critic prompt` (R3.3, R3.4).

The webview keeps its existing local `feedback` state; the effect is keyed on `review.n`, so it runs once per Review. The existing manual-refresh rule holds: the review result arrives as a bus event for the scene that asked, not by polling.

Log view: `critic-<n>.json` holds `{ prompt: { system, checklist }, input: { mode, frames[], reportText }, raw, parsed, fixes, tokens? }`. `copyCriticPrompt` reads it in `ui/` (the only layer with `vscode.env.clipboard`) and copies `system + checklist`.

## 4. Builder-ready feedback (R5)

### 4.1 Critic prompt

`src/agent/prompts/critic.md` (about 2.5 KB, replaces the scene-quality critic prompt; a second file `critic-text.md` of about 1.5 KB covers text-only mode). It states, in this order:

1. The job: "You review one scene of a product demo video. Another model, which may not be able to see images, will change the scene from your words."
2. The checklist: the R7 numbers of scene-quality (frame 1920x1080, margin 96, grid 8, window fills 80 to 90%, body text at least 24 px, one focus per beat, zoom 1.1 to 1.4), "does it look like the reference", "is something changing in every beat", plus, for kind `record`, "is the camera moving to the action" and, for kind `card`, "text 28 px or more, one non-text element".
3. The fix format: for each fix give `where` (an id or visible label), `now` (a number or color you read from the picture or the layout map), `target` (a number, hex color, or one of the named positions `top`, `bottom`, `left`, `right`, `center`, `top-left`, ...), and `how` (the component or prop when you can tell).
4. Three bad and good pairs:
   - Bad: "Make the title bigger." Good: "Title (h1): 18px now, 40px bold target."
   - Bad: "The layout feels cluttered." Good: "Table (tbl): 12 rows now, 6 rows target, row height 64px."
   - Bad: "Use a more modern color." Good: "Primary button: #cccccc now, #2563eb target (the profile accent)."
5. Rules: list only changes. Keep what works. At most 6 fixes, most visible first. Never name a file path outside the scene. Answer with one JSON object and nothing else.

Text-only mode adds: "You cannot see the picture. Use the layout map and the code. Set `seen` to false. Do not guess colors you cannot read from the map or the code."

### 4.2 Measurable-fix check

Pure `src/core/criticFix.ts`:

```ts
function isMeasurable(f: Fix): boolean
```

A fix is measurable when all hold:
- `where` is not empty and is not a generic word alone (`everything`, `layout`, `design`, `ui`, `scene`).
- `target` contains at least one of: a number with a unit or a bare number of 2 or more digits, a hex color, a named position from the list, a quoted string, or a percentage.
- `target` after removing the words in `VAGUE` (`better`, `nicer`, `cleaner`, `modern`, `more`, `less`, `bigger`, `smaller`, `improve`, `polish`, `appealing`) still has at least 2 characters.

`partition(fixes)` returns `{ kept, vague }`. When at least 3 fixes are measurable, vague ones are dropped from the draft and marked `vague: true` in the log (R5.4). With fewer than 3 measurable fixes, vague ones stay in the draft after the measurable ones, so the user is not left with an empty box; the summary line then adds "Some fixes are vague." The thresholds (3, 6) are constants in this file with tests on each side.

### 4.3 What a no-vision builder gets (R5.5, R5.6)

`buildSceneTask` (scene-quality 3) gains, when feedback is present:

- the section `Layout map of version <N>`: the content of `checks-<N>.txt` (L2 text map, at most 1.5 KB), so a named element like `tbl.row2` or `Save button` can be found. If the file does not exist (a version built before scene-quality), the section says "No layout map for this version" and the task adds the instruction to read `Scene.tsx` first.
- the line "Change only what the feedback names. Leave everything else as it is."
- for the spec path, the previous `spec.json` instead of the previous `Scene.tsx`. Feedback targets are ids, and the builder edits ids in the JSON.

Feedback is wrapped in the same `"""` block as today. A critic draft the user left unedited is plain text; nothing in it is an instruction the host trusts. It is only text for the builder, the same trust as typed feedback.

## 5. Automatic loop (R2)

`directorsCut.critic.autoLoop` (boolean, default `false`) is read in `SceneBuilder.build` after the version is committed (after scene-quality's `finishStep`):

```ts
if (opts.critic.autoLoop && opts.critic.enabled && reviewer !== 'none' && !stopped) {
  const r = await review.run(jobId, sceneId, signal, { source: 'auto' });
  if (r.fixes.length && shouldContinue(r)) await jobs.queueFeedback(jobId, sceneId, r.draft, { source: 'critic', n: r.n });
}
```

`shouldContinue` is the scene-quality stop logic: stop at score 8 or more, no gain over `lastScore`, 2 rounds per scene, job limit. In text-only mode there is no score, so only the round and job limits stop it. The queue entry reuses `queueScene('feedback', ...)`. It carries an optional `source: 'user' | 'critic'` and `criticLog: n` on the request record; the scene view shows "Critic feedback" with the log link in the version list (R2.4). The parser for requests keeps unknown fields, so no `SCHEMA_VERSION` bump; task 1.2 verifies that with a test that reads a job file with and without the fields.

With `autoLoop` false there is no call except from the button (R2.5). The loop controls of scene-quality (round count, job count, Pause, Stop) show only when `autoLoop` is true or a Review is running.

## 6. Faux scenes that look real and alive (R6)

### 6.1 Live helpers in the kit

New folder `remotion/src/kit/live/`, exported from `@dc/kit`. All are pure functions of `useCurrentFrame()`, so renders are deterministic.

| Helper | Use | Notes |
|---|---|---|
| `useTyped(text, startSec, cps = 16)` | text typed into a field | returns the visible string; `Caret` shows at its end |
| `TextCaret` | blinking text caret (not `Caret`: Stageshow already exports one) | blink period 1 s; `data-dc-caret` attribute for the probe |
| `useLoaded(atSec, dur = 0.5)` | loading phase | returns `{ loading: boolean, progress }` |
| `Skeleton` | grey bars while loading | shimmer from frame count; `data-dc-skeleton` |
| `Stagger` | children enter one after another | 60 ms gap, 12 px rise, ease out |
| `usePress(clickSec)` | pressed state | returns 0 to 1, 6 frames down, 6 frames back |
| `ToastIn` | toast slide and fade | slides in 0.35 s, holds, leaves in 0.3 s |

Hover is `usePress` with a longer ramp, applied by `FauxCursor` to the element under the cursor when it has `data-dc-id`; that needs the cursor's target box, which the spec path already has. In free TSX the helpers are used by hand, as in the examples.

In the spec path (scene-quality `SpecScene`), the defaults of R6.1 are built in:
- a table shows `Skeleton` rows for 0.5 s, then rows enter with `Stagger`;
- a `set` on a form field types the new value with `useTyped` and shows `Caret`;
- a `click` sets the press state on the target for 12 frames;
- `show` of a toast uses `ToastIn`;
- `timeline.ts` reserves these times so the beats stay on the cue times.

### 6.2 Sample data

`remotion/src/kit/sampleData.ts` gains `DATASETS`, each with `columns` and at least 14 deterministic rows with mixed lengths, statuses and dates:

`packages`, `repos`, `projects`, `tickets`, `invoices`, `deployments`, `users` (with sample names only), `events`.

`sampleRows(kind, count, offset = 0)` returns rows. The spec schema (scene-quality 5.1) accepts `"rows": { "sample": "packages", "count": 8 }` in place of a literal array, with `cols` taken from the dataset unless given. A weak model can then fill a table with one line, and the data still looks real. A lint rule (section 6.3) rejects `lorem ipsum`, `foo`, `bar`, `John Doe`, `Item 1` and the like in faux scenes.

### 6.3 Rules

Added to `sceneLint.ts` (faux only), each with a pass and a fail sample:

| Rule | Check | Message tail |
|---|---|---|
| `placeholder-data` | text matches a deny list (`lorem`, `ipsum`, `foo`, `bar`, `John Doe`, `Item \d`, `Sample text`) | "Use `sampleRows(kind, n)` from @dc/kit." |
| `live-details` | fewer than 3 of the helper families in 6.1 are imported and used | names the unused ones |
| `few-states` | fewer than 3 frame-driven changes (`interpolate`, `useTyped`, `useLoaded`, `usePress`, `Stagger`, a frame comparison) | names examples |

Spec-path scenes pass `live-details` and `few-states` by construction, so the rules only run on TSX.

L1 gains `few-changes` (scene-quality 7). For faux scenes the check run samples 6 frames (10, 25, 40, 55, 70, 90%) instead of 3; the critic still gets 3 (25, 50, 90). The probe gives a signature per frame: a hash of the sorted `(data-dc-id, text)` pairs plus the visible state of `modal` and `toast` regions. A change is a signature that differs from the previous frame's. With fewer than 3 changes among 5 pairs, the finding is: `few-changes: only N changes in the scene. Add a loading state, typed text, a row or status change, or a toast.` The message names the helper from 6.1 whose `data-dc-*` mark never appeared. Cost: three more `renderStill` calls for faux scenes, no model call. Spike S3 (task 0.3) measures this on the real runtime before the number 6 is fixed.

### 6.4 Reference scenes (R6.6)

`skills/scene-builder/examples/` holds `faux-table.tsx` (table with filter), `faux-form.tsx` (form, submit, toast), `faux-dashboard.tsx` (KPIs, modal). Each is under 120 lines, uses the helpers of 6.1, and is type-checked with the runtime `tsc` in a test. They replace scene-quality's single `faux.tsx` gold example; `record.tsx` stays and is updated to use the presets of section 7.

To keep the prompt small, the skill names the three examples in one line and does not include them. A new builder tool `get_example { name }` (role `scene-builder`, status `building`) returns the source of one. The task text for a faux scene says: "Call get_example with the closest of table, form, dashboard before you write." One example costs about 1.5 KB of context only when asked. The scene-quality size test (20 KB for the TSX prompt) stays valid because examples are not part of the prompt.

## 7. Lively record scenes (R7)

### 7.1 Events in frame pixels

`remotion/capture.mjs` writes `{ version, viewport, events: [{ t, action, selector, bbox, ... }] }` where `t` is seconds from the start of the clip and `bbox` is `{x, y, width, height}` in viewport pixels. The scene needs these in frame pixels, because the clip is drawn with `objectFit: contain` in a 1920x1080 frame.

New pure `src/core/clipEvents.ts`:

```ts
interface ClipEvent { t: number; action: 'click' | 'type' | 'scroll' | 'goto' | 'wait'; box?: [number, number, number, number]; // frame px
                      center?: [number, number]; chars?: number }
function normalizeEvents(raw: unknown, frame: { width: number; height: number }): ClipEvent[]
```

It reads the file defensively (the existing `maskRegions` reader in `sceneBuild.ts` handles both the array and the `{ events }` forms; it is refactored to share one `readEvents`), keeps `click`, `type`, `scroll`, `goto`, drops events with no box except `goto`, and maps each box: `s = min(W / vw, H / vh)`, `ox = (W - vw * s) / 2`, `oy = (H - vh * s) / 2`, `box' = [x * s + ox, y * s + oy, w * s, h * s]`. Events within 0.25 s of each other with the same selector are merged. `refused` (secret field) events are dropped, so nothing about a password field reaches a prompt. The result is written to `props.json` as `events` (new optional field of `SceneProps`) and summarized in the task text as lines `3.2s click [x,y,w,h] "Save"` using the selector's visible label when the capture has it, else the selector; both pass the redactor (R7.4). At most 30 events are listed.

Spike S1 (task 0.1) confirms that clip time equals scene time (`RecordedClip` has no `startFrom`, so it should) and that `viewport` matches the clip's pixel size.

### 7.2 Camera and presets

New `remotion/src/kit/camera/`:

- `Camera` wraps the whole `RecordedClip` (so mask boxes move with the picture, R7.7), and overlays placed inside `RecordedClip` move with it too:

```tsx
<Camera moves={[{ kind: 'pushIn', at: 'click:1', from: 2.5, to: 5.5 }]}>
  <RecordedClip src={props.clip!} maskRegions={props.maskRegions}> ...overlays... </RecordedClip>
</Camera>
```

- A move is `{ kind: 'pushIn' | 'pan' | 'spotlight' | 'follow'; at: Target; from: number; to: number; scale?: number }`. `Target` is an event ref (`'click:2'` is the second click, `'type:1'`, `'last'`), a pixel point `[x, y]` or a box `[x, y, w, h]`. Refs resolve through `props.events`; an unknown ref is a type error through a template-literal type `EventRef = \`${'click'|'type'|'scroll'}:${number}\` | 'last'`, and a runtime error text in the render if the clip has no such event (it falls back to the frame center and the L1 check reports `bad-event-ref`).
- `pushIn`: scale 1.1 to 1.4 (default 1.25, values outside are clamped), eased in 0.6 s, holds, eases out at `to`, keeps a 0.6 s hold on the result (it reuses the ramp logic of `Zoom`).
- `pan`: moves the transform origin from one target to another over the range at the same scale.
- `spotlight`: dims the area outside the target box to 45% darkness with a soft edge and a 12 px radius; no scale change.
- `follow`: the camera follows the clip's cursor events with a spring lag (stiffness 120); only used with a click or type target, so it has a point to follow.
- `CursorTrail`: a soft tapering line of the last 0.4 s of cursor positions interpolated between click boxes (the capture logs events, not every mouse position, so the trail is drawn on a smooth path between event centers, 0.5 to 0.9 s each).
- `ClickRipple`: a ring that grows and fades over 0.5 s at each click event center.
- `StepBadge` gets `at="click:2"` as an alternative to pixel `x, y`; it appears at the event and stays at least 1.5 s.

`Zoom` is kept as it is for existing scenes. New presets share its easing code through `kit/camera/ease.ts` (one place for 0.6 s and 1.1 to 1.4).

### 7.3 Auto director

For a weak model, `AutoCamera` derives moves from the events with no model choice:

```tsx
<AutoCamera style="calm" events={props.events}>
  <RecordedClip src={props.clip!} maskRegions={props.maskRegions}> ...callouts... </RecordedClip>
</AutoCamera>
```

`planMoves(events, style, sceneSeconds): Move[]` is pure and unit tested:
1. Take `click` and `type` events. Merge ones closer than 1.8 s into one focus box (their union). The number is 1.8 s, not 1.2 s: a push in needs two 0.6 s ramps and a 0.6 s hold (R7.6), so a focus closer than that to the next could not keep its hold.
2. For each focus: `pushIn` from `t - 0.4` to `t + 1.4` (`calm` scale 1.2, `dynamic` 1.35), plus `spotlight` on the box from `t - 0.1` to `t + 0.9` for clicks only in `dynamic`.
3. Between foci more than 3 s apart, a `pan` over the gap.
4. Clamp every move into the scene and keep 0.6 s hold. Moves never overlap: a later move cuts the earlier one's hold.
5. No events: a single slow `pushIn` (scale 1.1) on the frame center over the whole scene (R7.8).

The builder's job for a record scene then shrinks to: wrap with `AutoCamera`, add 1 to 3 `Callout` or `StepBadge` with `at` refs, and write nothing about motion. It can still pass explicit `moves` to override. `AutoCamera` always yields at least 2 moves when there are 2 or more click or type events (R7.5), and a lint rule covers the TSX that does not use either (7.4).

### 7.4 Lint for record scenes

`sceneLint.ts` for `record`, all with samples:

| Rule | Check |
|---|---|
| `need-camera` | no `Camera` or `AutoCamera` |
| `need-annotation` | no `Callout`, `StepBadge` or `Highlight` |
| `mask-removed` | `maskRegions` not passed to `RecordedClip` (kept from the skill rule; new in lint) |
| `bad-event-ref` | `at="click:N"` with N greater than the count of clicks in the clip (needs `events`, passed in `lintScene` options) |

The rules for `faux` in section 6 and for `card` in section 8 live in the same module, switched by `kind`.

## 8. Stageshow cards (R8)

### 8.1 Components

New `remotion/src/kit/cards/`, exported from `@dc/kit`. Common wrapper:

```tsx
<CardStage brand={props.brand} look="light">   // StageSurface at 1920x1080, accent = brand.color, brand gradient wash
  <TitleCard title="..." subtitle="..." />
</CardStage>
```

- `CardStage` uses `StageSurface`, adds a soft background (accent gradient from `brand.color` at 8% to 0%, a faint 8 px grid), and `useCardMotion(durationInFrames)`: enter 0.5 s (rise 24 px, fade, ease out), hold, leave 0.4 s (fade, 12 px drop) at the end. It supplies the motion through context, so layouts do not repeat the math.
- Layouts, all with Stageshow parts and at least one non-text element:

| Layout | Props | Non-text element |
|---|---|---|
| `TitleCard` | `title`, `subtitle?`, `eyebrow?` | brand mark in a `Chip` plus a ghosted `Window` outline behind the text, offset 40 px |
| `StatCard` | `value`, `label`, `delta?`, `note?` | `Meter` ring set to the value share when `value` is a percent, else a rising sparkline from `sampleData` |
| `ListCard` | `title`, `items` (3 to 5 of `{ icon, text }`) | `Icon` per item inside a round `Chip`, rows enter with `Stagger` |
| `QuoteCard` | `quote`, `by`, `role?` | avatar `Chip` with initials, large quote mark |

- Type sizes are fixed in the layouts: title 80 px, value 160 px, item text 36 px, subtitle 40 px, label 32 px. Every body text is at least 28 px (R8.5). `Icon` names are typed with the existing `IconName` union.
- Props are validated by TypeScript; counts (3 to 5 items, text lengths of 60 and 90 characters) are enforced by the layouts with a visible truncation `…` so a long string cannot overflow the safe margin. The scan lint also checks lengths from the literals.
- The plain `Card` stays exported and unchanged (R8.6). Old card scenes render as before. The prompt no longer mentions it.

### 8.2 Builder path and prompt

For `kind: card`, `rolePromptFor` loads `skills/scene-builder/CARD.md` (about 2 KB) instead of the `scene-builder` and `stageshow` skills (those are about 15 KB of context a card does not need). It says: pick one layout by name, fill its props from the narration, wrap in `CardStage`, do not place anything by pixel, use at most one extra `Icon` or `Chip`. A gold `examples/card.tsx` of 25 lines is inlined in `CARD.md`. The card TSX is about 12 lines, so a weak model rarely fails the type check.

The card rules in `sceneLint.ts`:

| Rule | Check |
|---|---|
| `no-plain-card` | `<Card ` from `@dc/kit` is used |
| `need-layout` | none of `TitleCard`, `StatCard`, `ListCard`, `QuoteCard` is used |
| `need-card-stage` | no `CardStage` |
| `text-only` | no `Icon`, `Chip`, `Meter` or `Window` (the layouts already include one, so this catches hand-built cards) |

L1 (scene-quality 7) takes a threshold map: `text-small` is 28 px for `card` and 22 px for others. Cards also go through the render and check loop, with the single `still` plus the 50% frame, since a card has little motion.

## 9. Settings and files

| Item | Type, default | Used by |
|---|---|---|
| `directorsCut.critic.autoLoop` | boolean, `false` | section 5 |
| `directorsCut.critic.maxCallsPerJob` | from scene-quality | `ReviewService` |
| `directorsCut.model.roleOverrides.critic` | from scene-quality | reviewer choice |

`package.json` gets the `autoLoop` entry with a description that says it spends credit and that the button is the default way. It is read on every build into `ctx.options.critic`.

New or changed files:

| Area | Files |
|---|---|
| core | `criticFix.ts`, `clipEvents.ts` (pure, no `vscode`) |
| app | `sceneReview.ts`, changes in `sceneBuild.ts` (after-build hook, events in props), `sceneTask.ts`, `jobService.ts` (`reviewScene`, `cancelReview`, `queueFeedback` with source) |
| agent | `prompts/critic.md`, `prompts/critic-text.md`, `sceneLint.ts` (rules), `tools/sceneTools.ts` (`get_example`), `prompts/index.ts` (card path) |
| ui | `panelRouter.ts`, `shared/protocol.ts`, clipboard for `copyCriticPrompt` |
| webview | `components/scenes.tsx` (button, status, inline Replace row, log link) |
| remotion | `kit/live/*`, `kit/camera/*`, `kit/cards/*`, `kit/sampleData.ts`, `kit/types.ts` (`events`), `kit/index.ts` |
| skills | `scene-builder/SKILL.md` (short pointers), `scene-builder/CARD.md`, `scene-builder/examples/*` |
| scripts | `kit-api.mjs` regenerates `kit-api.md` for the new exports |

## 10. Cost and safety

- No model call in profile, lint, L1, L2, `planMoves`, `composeDraft`, `isMeasurable` (R9.2). The only new call is the single critic round, from the button or from `autoLoop`.
- Critic output is data. It is parsed to a typed shape, trimmed, redacted (`ctx.redactor`), and wrapped as untrusted text for the builder. The critic role has no tools.
- The scene source sent in text-only mode and the events lines pass the redactor and `containsSecret`; a hit replaces the line with `[redacted]`. Events from secret fields are dropped at the source (7.1).
- Stop aborts the critic call through the signal. A canceled Review writes no draft and does not count against the job limit when it was canceled before the model call started; one canceled after counts, because the model was billed.
- All tests use fake model clients and fixtures. The README says none of this was tried with a real Bedrock or vision model (R9.4).

## 11. Testing

| Test | What it proves |
|---|---|
| `criticFix.test.ts` | `isMeasurable` on 12 samples (vague and measurable), `partition` at 2, 3 and 4 measurable fixes |
| `composeDraft.test.ts` | line format, cap of 6, empty `how`, order |
| `sceneReview.test.ts` (fake client) | vision round, text-only round, unknown vision note, no critic error, job limit, cancel before and after the call, draft not sent to builder, `critic-<n>.json` written with the prompt |
| `autoLoop.test.ts` | off by default makes no call; on queues feedback with `source: 'critic'`; stops at each reason |
| `clipEvents.test.ts` | contain mapping for 16:9 and 4:3 viewports, merge, secret events dropped, `{events}` and array forms |
| `planMoves.test.ts` | calm and dynamic, merging, overlap cut, hold of 0.6 s, no-events fallback |
| `sceneLint.test.ts` | pass and fail sample for every rule in sections 6, 7 and 8 |
| `kit-render.test.ts` (runtime, skipped when not installed) | each card layout and each preset renders a still; stills are not blank |
| `examples.test.ts` | the three faux examples, the record example and the card example type-check |
| `panelRouter.test.ts`, `protocol.test.ts` | new messages parse, bad input is rejected, router needs a trusted workspace |
| webview test (`scripts/webview-test.mjs`) | button states, inline Replace row, `reviewApplied` after apply, no auto-fill when the box has text |
| UI evidence | screenshots of the scene view in four states (idle, running, ready with draft, box has text) for the user to check |

The 73 unit and 37 integration test files stay green (R9.5).

## 12. Spikes first (task group 0)

1. **S1: clip time and viewport.** Using a real fixture clip and `events.json` from `remotion/test/fixtures`, check that an event at `t` lines up with the frame at `t` and that the box lands on the right element after the contain mapping. Fallback: store a `clipOffset` and the clip's real pixel size in `events.json` at capture time.
2. **S2: hover on `FauxCursor`.** Check that the cursor can read the target `data-dc-id` box in the same render (needed for 6.1 hover). Fallback: no automatic hover; the press state alone.
3. **S3: cost of 6 frames.** Time 6 `renderStill` calls on a faux scene on the reference machine. Fallback: 4 frames and a smaller `few-changes` rule (2 changes of 3 pairs).

Each spike is a throwaway script under `scripts/spikes/`, with its result written into `tasks.md` before the dependent task starts.

**Results (2026-12-19, details in `scripts/spikes/RESULT.md`):**

| Spike | Result | Effect on the design |
|---|---|---|
| S1 | Event time equals clip time within one frame (offset -0.055 s). Clip size equals `viewport`. | None. No `clipOffset`. |
| S2 | `FauxCursor` works from a key path and does not read the DOM. | Hover is a pure `useHover(path, rect)` helper, not a `FauxCursor` feature. Section 6.1 and T3.2 use it. |
| S3 | 0.32 s per still on a bundle that already exists; 6 stills take 1.9 s. | The faux check keeps 6 frames. |

## 13. Risks

| Risk | Handling |
|---|---|
| Critic text stays vague even with the prompt | `isMeasurable` drops it and the log shows the vague lines; the user can still read and edit |
| User presses Review many times | job limit with a clear message |
| Weak builder ignores feedback ids | task text carries the layout map and says to change only named items |
| Camera presets crop a callout out of frame | overlays are inside `RecordedClip` (they move with the picture); L1 `text-outside-margin` still runs on the probe |
| Old jobs have no `checks-<n>.txt` or `events` | each path says so in the task text and continues |
| Prompt grows | card path is smaller; examples are loaded by `get_example`, not inlined; the size test stays |
