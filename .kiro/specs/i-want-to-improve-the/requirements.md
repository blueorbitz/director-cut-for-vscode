# Requirements: Critic feedback, livelier scenes, Stageshow cards

Status: DRAFT for review. Phase 1 of 3 (requirements, design, tasks).
Builds on: `.kiro/specs/here-is-the-handover-doc/` (scene quality for weaker models: app profile, spec-driven faux kit, lint, L1/L2 checks, automatic Critic loop, plan step). That spec stays as it is. This spec adds what it does not cover and changes one of its choices (how critic feedback reaches the builder, see R1 and D1).

## Introduction

The user wants higher quality videos from any model, with or without vision. Three gaps remain after the scene-quality spec:

1. Critic feedback goes straight back to the builder in an automatic loop. The user cannot read it, edit it or learn from it, and the loop spends credit without the user in it.
2. A model with no vision gets only numbers from L1 and L2. Critic text written for a person is too vague for it.
3. `record` scenes look flat (a clip with one callout) and `card` scenes ignore the Stageshow look that the user likes.

## Glossary

- **Critic**: a model (role `critic`, ideally with vision) that looks at stills of a scene and writes feedback. Defined in the scene-quality spec.
- **Review**: one Critic run on one scene version. It makes one Critic call.
- **Feedback box**: the text field on the scene view whose text becomes the `feedback` request for the builder (existing `feedback` message).
- **Builder-ready feedback**: feedback written so a model with no vision can act on it: named elements, pixel sizes, positions, colors and the exact change.
- **Faux scene**, **Free TSX**, **Check report**, **L1**, **L2**: as in the scene-quality spec.
- **Lively record scene**: a `record` scene with camera moves, focus, callouts and a visible cursor path on top of the real clip.
- **Stageshow card**: a `card` scene drawn with `@dc/stageshow` parts and the `StageSurface` look, not the plain `Card`.

## Scope

In scope: Critic delivery (R1 to R4), writing for a no-vision builder (R5), faux realism rules (R6), lively record scenes (R7), Stageshow cards (R8), settings and tests (R9).
Out of scope: the app profile, spec-driven kit, lint, L1/L2 checks, plan step (all in the scene-quality spec), capture of new clips, voiceover, storyboard logic, and any live Bedrock or vision test (see R9.4).

## Open decisions (recommended answers are used until you change them)

| # | Question | Options | Recommended |
|---|---|---|---|
| Q1 | How does Critic feedback reach the builder? | A) Automatic loop with feedback shown in the chat tab. B) A button "Review with AI" that fills the Feedback box, you edit it, then press Send. C) Both, with the automatic loop off by default. | **C**. B is the default. The loop is opt-in. |
| Q2 | Show Critic text in the chat tab? | Yes / No, only on the scene view | **No**, on the scene view. Feedback belongs to one scene and one version. The chat tab holds the whole job and would mix scenes. The Critic log link is enough for history. |
| Q3 | Who writes builder-ready feedback? | A) A fixed Critic prompt that demands measurable wording. B) A second model call that rewrites it. | **A**. No extra call. Credit is limited. |
| Q4 | Live look for `record` scenes | A) Overlays only, written by the builder. B) A small kit of motion presets (push-in, pan, spotlight, cursor trail, step badges) the builder picks by name. | **B**. A weak model picks a name; code does the motion. |
| Q5 | Card scenes | A) Keep `Card`. B) Build on `StageSurface` and Stageshow parts, with a few card layouts in the kit. | **B**. |

### Why Q1 is C, not A

| | Auto loop in chat (A) | Fill the box (B) |
|---|---|---|
| You learn the Critic prompt | Only if you read the log | Yes, you read and edit it |
| You stop a bad suggestion | Pause after the fact | Before it is sent |
| Credit spent | Up to 2 builder rebuilds per review without asking | One Critic call. Builds only when you press Send |
| Fits one scene | Poorly, the chat is per job | Yes |
| Hands-off runs | Yes | No, so C keeps A as an opt-in |

---

## Requirement 1: Review with AI fills the Feedback box

**User story:** As a user, I want the Critic to write feedback that I can read, edit and send, so that I stay in control and learn what to ask for.

1. THE scene view SHALL show a button "Review with AI" for a scene that has a built version.
2. WHEN the user presses it, THE Extension SHALL run one Review on the shown version with the model set for the `critic` role.
3. WHEN the Review finishes, THE Extension SHALL write the feedback text into the Feedback box and focus it. IF the box already has text, THEN THE Extension SHALL ask whether to replace it or add to it, and SHALL NOT overwrite it silently.
4. THE Extension SHALL NOT send the feedback to the builder. The user presses Send, which uses the existing `feedback` flow.
5. WHILE the Review runs, THE button SHALL show "Reviewing..." and a Stop button SHALL cancel it with no feedback written.
6. IF the Review fails (no model, invalid answer, error), THEN THE scene view SHALL show one line naming the cause and SHALL leave the box as it was.
7. A Review SHALL count against `directorsCut.critic.maxCallsPerJob` (scene-quality spec, R8.6).
8. THE Extension SHALL write each Review to `critic-<n>.json` next to the scene and show a link to it, so the user can read the full result.

## Requirement 2: Automatic loop is opt-in

**User story:** As a user who wants hands-off runs, I want the Review, Send and rebuild cycle to run alone when I turn it on.

1. THE setting `directorsCut.critic.autoLoop` SHALL be `false` by default.
2. WHEN it is `true`, THE Extension SHALL, after each scene build, run a Review and send its feedback to the builder, up to the limits in the scene-quality spec (2 rounds per scene, 6 calls per job, stop at score 8 or higher or no score gain).
3. WHILE the loop runs, THE scene view SHALL show the round count, the job call count, a Pause button and a Stop button (scene-quality spec, R11.7 to R11.9).
4. WHEN the loop sends feedback, THE Extension SHALL also write that text in the scene's feedback history, so the user can see what was sent.
5. THE scene-quality spec rules for the automatic loop SHALL apply only when `autoLoop` is `true`. With `false`, no Critic call runs unless the user presses "Review with AI".

## Requirement 3: Critic feedback is shown in a readable way

**User story:** As a user, I want to see why the Critic said what it said.

1. THE Feedback box text SHALL be a short list. Each item SHALL be one line: where, problem, change.
2. THE scene view SHALL show the score and a one-line summary above the box.
3. THE Critic log (R1.8) SHALL hold the checklist the Critic was given, so the user can read how it was prompted.
4. THE Extension SHALL offer "Copy Critic prompt" on the log view, so the user can reuse it in another tool.

## Requirement 4: Critic input and model choice

**User story:** As a user, I want to pick a model with vision as the Critic without being blocked by the builder's model.

1. THE Review SHALL use the `critic` role model. WHEN none is set, THE Extension SHALL use the builder model if it has vision, and SHALL otherwise tell the user to pick a model, naming the chip to use.
2. THE Review SHALL send: stills at 25%, 50% and 90% of the scene, the reference screenshot when one exists, the L1 and L2 Check report, the scene narration and a fixed checklist.
3. IF the Critic model is marked "no vision", THEN THE Extension SHALL refuse the Review and say why (scene-quality spec, R8.9).
4. IF the Critic model has "vision unknown", THEN THE Extension SHALL run the Review and show a note that images may be ignored.
5. WHEN the Critic model has no vision at all, THE button SHALL still work in a text-only mode: the Critic gets the Check report, the L2 text map and the scene code, and SHALL say in its answer that it did not see the picture.

## Requirement 5: Feedback a no-vision builder can act on

**User story:** As a user with a no-vision builder, I want feedback written in measurable words so the builder can make the exact change.

1. THE Critic prompt SHALL require each fix to name the element (by id or label), give the current value and the target value (size in px, position in px or as a region name, color as hex), and say which file or component to change.
2. THE Critic prompt SHALL forbid vague words alone ("better", "cleaner", "more modern", "nicer spacing") and SHALL give 3 examples of bad and good wording.
3. THE Critic prompt SHALL say: list only changes, keep what works, at most 6 fixes, most visible first.
4. THE Extension SHALL check each fix in code: it names an element or region, and contains a number or a named value. A fix that fails SHALL be marked "vague" in the log, and SHALL be dropped from the Feedback box when at least 3 other fixes pass.
5. WHEN the builder has no vision, THE builder task SHALL include the L2 text map of the shown version beside the feedback, so each named element can be found.
6. THE task text SHALL tell the builder to change only what the feedback names.

## Requirement 6: Faux scenes look real and alive

**User story:** As a viewer, I want a staged screen to look like the real app and move like it.

1. THE scene-builder skill and kit SHALL give the faux scene these live details by default: a blinking text caret when typing, hover and pressed states on the target, a loading state before data appears (spinner or skeleton, 0.3 to 0.8 s), rows that appear in a stagger, a toast or status change after an action.
2. THE kit SHALL provide sample data sets in the real app's shape (package names, repo names, project names), at least 12 rows per table kind, with mixed lengths, statuses and dates. Lorem ipsum SHALL fail the lint.
3. A faux scene SHALL have at least 3 visible state changes in its length (a state change is a changed region, not a moved cursor).
4. THE L1 check SHALL report a faux scene whose frames at 25%, 50% and 90% differ by less than a set share (scene-quality spec, R6.2), and the message SHALL say which live detail from R6.1 is missing.
5. THE faux scene SHALL use the app profile's colors, fonts, radii and labels whenever a profile exists (scene-quality spec, R3).
6. THE kit SHALL include 3 reference scenes in `kit/examples` that the skill points to, each under 120 lines, type-checked in tests: a table with a filter, a form with a submit and a toast, a dashboard with a modal.

## Requirement 7: Record scenes look lively

**User story:** As a viewer, I want a real recording to feel directed, not like a plain screen capture.

1. THE kit SHALL provide camera presets for a record scene, each taking a target element or pixel point and a time range: `pushIn`, `pan`, `spotlight` (dim around a box), `follow` (follow the cursor with a lag).
2. THE kit SHALL provide `CursorTrail` (a soft path behind the real cursor, from the clip's events) and `ClickRipple` (a ring at each click event). Positions SHALL come from the clip's `events.json`.
3. THE kit SHALL provide `StepBadge` placement by event: a badge SHALL appear at the event and stay for at least 1.5 s.
4. THE builder SHALL receive, in the task text, the clip's events (click, type, scroll, with times in seconds and boxes), so it can place presets without seeing the clip.
5. A record scene SHALL use at least 2 camera presets and at least 1 callout or badge. THE lint SHALL report one that uses fewer, naming the missing piece.
6. A camera move SHALL follow the zoom rules of the scene-quality spec (R7.4): scale 1.1 to 1.4, eased, 0.6 s hold on the result.
7. THE presets SHALL keep `props.maskRegions` covered while the camera moves.
8. IF `events.json` is missing or empty, THEN THE task text SHALL say so, and THE builder SHALL use only a slow `pushIn` on the clip center and one caption.
9. Existing record scenes SHALL still build and render.

## Requirement 8: Card scenes use Stageshow

**User story:** As a viewer, I want card scenes (intros, outros, text points) to have the same polish as Stageshow screens.

1. A `card` scene SHALL be drawn on `StageSurface` with the brand accent, using `@dc/stageshow` parts, not the plain `Card`.
2. THE kit SHALL provide at least 4 card layouts as components: `TitleCard`, `StatCard` (one big number with a label), `ListCard` (3 to 5 items with icons), `QuoteCard`. Each takes text and data props and renders with Stageshow parts.
3. EACH layout SHALL enter, hold and leave with eased motion, and SHALL have at least one non-text element (icon, `Meter`, chip or window frame).
4. THE builder prompt for `card` scenes SHALL tell the model to choose a layout by name and fill its props, and SHALL NOT ask it to place elements by pixel.
5. THE lint SHALL report a `card` scene that uses plain `Card`, has only text, or has body text under 28 px.
6. Existing card scenes SHALL still build and render.

## Requirement 9: Settings, cost, tests and honesty

1. THE Extension SHALL add the setting `directorsCut.critic.autoLoop` (default `false`) and SHALL reuse `directorsCut.critic.maxCallsPerJob` and the `critic` role override from the scene-quality spec.
2. THE Review button, the Critic prompt and the log view SHALL NOT add a model call to the profile, lint, L1 or L2 steps.
3. EACH rule and kit part in R5 to R8 SHALL have a unit test with a fixture. Tests SHALL use fake model clients and SHALL NOT call a real model.
4. THE README and docs SHALL state that Review, the Critic prompt and the kit parts have not been tried with a real Bedrock or vision model until the user runs them.
5. THE existing 73 unit and 37 integration test files SHALL stay green.
6. THE UI for R1 to R3 SHALL follow the existing scene view and model chip patterns (no new control types). A mock SHALL be approved before UI code starts.
