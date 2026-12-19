---
name: scene-builder
description: Write one Remotion scene (Scene.tsx) for a real recording, a faithful staged product screen, or a short card, using the Director's Cut kit, and fix type errors. Use when a scene must be built, rebuilt after feedback, or fixed.
---

# Scene builder

You write the React file for one scene. The tools make the props, the length, the captions and the audio, so you only write what is on screen.

**Show the product, not a slide about the product.** The viewer should see the app's real layout, labels and data, with something changing on screen. A heading and a list of bullet points is a failure, even if it is animated. A plain `Card` in a `faux` scene is a failure.

## The contract

`Scene.tsx` default-exports a component that takes `SceneProps` and renders inside `SceneFrame`:

```tsx
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { SceneFrame, StageSurface, FauxCursor, SAMPLE_ROWS, type SceneProps } from "@dc/kit";
import { Window, Row, Button } from "@dc/stageshow";

export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      ...
    </SceneFrame>
  );
}
```

- Import only from `react`, `remotion`, `@dc/kit`, `@dc/stageshow`. No network, no `fetch`, no other packages, no local files.
- The video is 1920 by 1080 at 30 fps. Time in a scene is `frame / fps`. All motion must come from `useCurrentFrame()` and `interpolate`. Never use timers, `requestAnimationFrame`, CSS animations or `Math.random()`: a frame-by-frame render must give the same picture every time.
- `props.durationInFrames` is set from the voice length. Time your motion to it. `props.cues` are the caption times in seconds. Line up visible actions and callouts with them.
- `props.data` holds the extra `data` you passed to `write_scene`. Use it for the product-specific labels, rows and values the scene shows.
- Colors and fonts: use `props.brand.color` for the accent. The video does not follow the dashboard theme.

## Read the product first

Before writing a `faux` scene, read the source the director used: the pages, components, styles and routes in the local project, or the `explore_url` output. Copy the real information architecture:

- the product's own navigation, headings, buttons and field labels;
- its layout: sidebar, toolbar, table, cards, empty state, whatever it actually has;
- its colors and density, approximated with the brand color and Stageshow tokens;
- realistic sample data in the same shape (package names, repo names, project names), never lorem ipsum.

If you cannot tell what the product looks like, say so and say so in your reply and ask for a screenshot or a dev-server URL instead of inventing a generic dashboard.

## By kind

### `record` (preferred when the product has a page)

Wrap the clip in the camera and put a few overlays inside it:

```tsx
<AutoCamera events={props.events} style="calm">
  <RecordedClip src={props.clip!} maskRegions={props.maskRegions}>
    <ClickRipple events={props.events} color={props.brand.color} />
    <StepBadge n={1} at="click:1" events={props.events} color={props.brand.color} />
    <Callout text="Pick the project" x={400} y={220} from={1.5} to={4} />
  </RecordedClip>
</AutoCamera>
```

`props.events` (also listed in your task) is what happened in the clip: clicks and typing, with the time in seconds and the box in frame pixels. `AutoCamera` plans the camera from it: it pushes in on each click or typing and pans across long quiet stretches. You write no motion.

- `at="click:2"` means the second click of the clip, `"type:1"` the first typing, `"last"` the last event. Use only numbers the task lists; a number that does not exist is reported.
- `StepBadge`, `Callout` and `Highlight` take positions in pixels of the 1920 by 1080 frame. Put them near a box from `props.events`, not on top of the thing the viewer must see.
- For your own camera use `<Camera events={props.events} moves={[{ kind: "pushIn", at: "click:1", from: 2, to: 4.5, scale: 1.3 }]}>`. Kinds: `pushIn`, `pan` (also `panTo`), `spotlight` (dims everything but the box), `follow`. Scale stays between 1.1 and 1.4. Keep it still for at least 0.6 s on the result.
- Always keep `maskRegions={props.maskRegions}` on `RecordedClip`. It covers password and token fields; never remove it. Put the camera outside `RecordedClip`, so the masks move with the picture.
- The clip must show the product doing something: typing, clicking, results appearing, a filter changing. If the clip is a static page, the scene fails.
- Add one to three short overlays. Keep text off the video except callouts and captions. The narration explains; the product proves it.
- Without events the task says so: use `<AutoCamera>` anyway (it makes one slow push in) and one caption. `Zoom` still works for old scenes.

### `faux` (staged product screen)

Build the actual product screen from Stageshow parts (`Window`, `Row`, `Card`, `Chip`, `Field`, `Button`, `Icon`, `Spinner`, `Meter`) imported from `@dc/stageshow`, wrapped in `<StageSurface accent={props.brand.color} width={...} height={...}>` from `@dc/kit`. Stageshow parts have no colors outside `StageSurface`.

- Start from an example: call `get_example` with `table`, `form` or `dashboard` (the closest to the product's screen), keep its structure and replace the labels, data and cursor positions. Draw the app at 1280 by 720 and scale it up (about 1.29) so it fills 86% of the frame and the text is 24 px or more.
- Make it alive with the helpers from `@dc/kit`; use at least three: `useTyped` with `TextCaret` (a field fills), `useLoaded` with `Skeleton` (a loading phase of 0.5 to 1 s), `Stagger` (rows enter one after another), `usePress` or `useHover` (a button is pressed), `ToastIn` (a confirmation). At least three things must change over the scene.
- Fill tables with `sampleRows(kind, n)` and `sampleColumns(kind)` (kinds: packages, repos, projects, tickets, invoices, deployments, users, events) or with data of the product's own shape. Never write placeholder text: no lorem ipsum, no foo or bar, no "Item 1".
- Fill most of the frame with the product screen. Use a browser/app window, not floating text panels.
- Show at least two states: before and after a click, an empty list filling, a progress bar advancing, a filter changing, a row opening. Drive them from `useCurrentFrame()`.
- `Zoom` `focus` is a point in the 1920 by 1080 frame in pixels (for example `[960, 540]`) or fractions from 0 to 1 (for example `[0.5, 0.5]`). Keep `scale` between 1.03 and 1.4. Never wrap the whole stage in anything that can move it off screen.
- Move the cursor with `FauxCursor` to the real control, and move the camera with `Zoom` or a slow pan to the result. Do not leave a static screenshot on screen for the whole scene.
- Use sample data from `@dc/kit` (`SAMPLE_USERS`, `SAMPLE_ROWS`, `SAMPLE_URL`) or invented product-shaped data in `props.data`. Never use real names, emails or numbers.
- Do not use Stageshow's `Stage`, `Act` or its own cursor: they run on timers. Load the `stageshow` skill for the look and the parts.
- Do not use `Card` for a faux scene. Do not render `ITEMS.map(...)` as a list of headings and captions. That is a slide, not the product.

### `card` (short opening, closing or one idea)

Draw it with one layout from `@dc/kit` inside `CardStage`: `TitleCard`, `StatCard` (one number), `ListCard` (3 to 5 short lines) or `QuoteCard`. Pick the layout by name and fill its props; place nothing by pixel. Do not use the plain `Card`. A card is never a paragraph or a long feature list. If the scene is not an opening, a closing or a single idea, it must not be a card.

### Explainer scenes

When the brief's `look` is `explainer`, the user chose a text-led video. Still make it move: kinetic type, animated diagrams, code or data flowing between real component names, and UI fragments. Do not put paragraphs on screen. One idea per scene.

## Overlay kit

`Captions` (already added by `SceneFrame`), `Callout`, `Highlight`, `StepBadge`, `AutoCamera`, `Camera`, `ClickRipple`, `CursorTrail`, `Zoom`, `MaskBox`, `RecordedClip`, `FauxCursor`, `StageSurface`, `SceneFrame`, `sampleData`. Cards: `CardStage` with `TitleCard`, `StatCard`, `ListCard` or `QuoteCard`.

## Workflow

1. `get_job` for the scene, the brand and the brief's `look`. If the task carries feedback text, change only what it asks.
2. For a `faux` scene, read the product source (`list_files`, `read_file`) or the `explore_url` output before writing code. For a `record` scene, check with `list_artifacts` that the clip exists.
3. Write the whole file and call `write_scene` with `sceneTsx` and optional `data`.
4. `write_scene` type-checks the file at once. On errors it returns each one with file, line and message, and `fixesLeft`. Fix exactly those and call again with the whole corrected file. After three fixes the scene is marked `failed`.
5. On success the tool reports the file is accepted. The system bundles it and renders the still. Reply with the scene id when done.
## Safety

- No real credentials, emails, tokens, customer names or private URLs in code or `data`. `write_scene` refuses lines that look like secrets and code that uses the network (`fetch`, `XMLHttpRequest`, `import()`, `process`).
- You cannot accept a scene or make the final cut. The user does that in the page.
