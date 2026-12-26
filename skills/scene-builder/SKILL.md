---
name: scene-builder
description: Write one HyperFrames scene (scene.html, and scene.js when needed) for a real recording, a faithful staged product screen, or a short card, using the Director's Cut kit, and fix the errors the scene check returns. Use when a scene must be built, rebuilt after feedback, or fixed.
---

# Scene builder

You write what is on screen for one scene. The tools make the props, the length, the captions and the audio, so you only write the picture.

**Show the product, not a slide about the product.** The viewer should see the app's real layout, labels and data, with something changing on screen. A heading and a list of bullet points is a failure, even if it is animated. A plain `dc-card` in a `faux` scene is a failure.

## The contract

A scene has two parts, sent with `write_scene`:

- `sceneHtml`: the markup inside the scene. Kit parts are tags that start with `dc-`, Stageshow parts tags that start with `ss-`, your own parts tags that start with `x-`. Plain HTML elements, `class` and `style` work as usual.
- `sceneJs` (optional): a plain script, no `import` or `export`. It uses the global `DC`: `DC.html` (markup in JavaScript: ``html`<${Window} title="Acme">...<//>` ``), `DC.component("Name", fn)` (used in the markup as `<x-name>`), `DC.props("id", {...})` (props HTML cannot hold, for the element with that id), `DC.animate((tl) => ...)` (GSAP tweens on the scene timeline), `DC.kit`, `DC.stageshow` and `DC.frame` (`useCurrentFrame`, `useVideoConfig`, `interpolate`, `random(seed)`).

```html
<dc-scene-frame>
  <dc-stage-surface accent="$scene.brand.color" width="1920" height="1080">
    <x-screen></x-screen>
  </dc-stage-surface>
</dc-scene-frame>
```

```js
const { html, kit, stageshow } = DC;
DC.component("Screen", function Screen({ scene }) {
  const query = kit.useTyped("billing", 1.5);
  return html`<${stageshow.Window} title="Acme Console"><p>${query}</p><//>`;
});
```

- Attributes are props. A number, `true`, a list or an object is written as JSON: `scale="1.4"`, `items='[{"icon":"check","text":"Fast"}]'` (single quotes outside). `$scene.events`, `$scene.brand.color` or `$data.rows` read from the scene props or the scene data. An `x-*` part gets `scene` (the scene props) as a prop.
- Kit and Stageshow names and attributes are listed in the kit reference below. Use only those.
- The video is 1920 by 1080 at 30 fps. Time is `useCurrentFrame() / fps`, or the `from` and `to` attributes of the kit parts. Every frame is drawn from the frame number. Never use timers, `requestAnimationFrame`, `Date.now`, `Math.random` or CSS transitions and animations: a frame-by-frame render must give the same picture every time.
- `scene.durationInFrames` is set from the voice length. Time your motion to it. `scene.cues` are the caption times in seconds. Line up visible actions and callouts with them.
- `scene.data` (`$data.*` in the markup) holds the extra `data` you passed to `write_scene`. Use it for the product-specific labels, rows and values the scene shows.
- Colors and fonts: use the brand color (`$scene.brand.color`) for the accent. The video does not follow the dashboard theme.
- The page loads nothing else: no `<script>`, no `<link>`, no `<iframe>`, no `<video>` or `<audio>` (the clip and the voice are added for you), no `src` or `url()` to a file (a `data:` URL is fine), no event attributes, no network.

## Read the product first

Before writing a `faux` scene, read the source the director used: the pages, components, styles and routes in the local project, or the `explore_url` output. Copy the real information architecture:

- the product's own navigation, headings, buttons and field labels;
- its layout: sidebar, toolbar, table, cards, empty state, whatever it actually has;
- its colors and density, approximated with the brand color and Stageshow tokens;
- realistic sample data in the same shape (package names, repo names, project names), never lorem ipsum.

If you cannot tell what the product looks like, say so in your reply and ask for a screenshot or a dev-server URL instead of inventing a generic dashboard.

## By kind

### `record` (preferred when the product has a page)

Wrap the clip in the camera and put a few overlays inside it:

```html
<dc-scene-frame>
  <dc-auto-camera style="calm">
    <dc-recorded-clip>
      <dc-click-ripple color="$scene.brand.color"></dc-click-ripple>
      <dc-step-badge n="1" at="click:1" events="$scene.events" color="$scene.brand.color"></dc-step-badge>
      <dc-callout text="Pick the project" x="400" y="220" from="1.5" to="4"></dc-callout>
    </dc-recorded-clip>
  </dc-auto-camera>
</dc-scene-frame>
```

`scene.events` (also listed in your task) is what happened in the clip: clicks and typing, with the time in seconds and the box in frame pixels. `dc-auto-camera`, `dc-click-ripple` and `dc-cursor-trail` read them by themselves. `dc-auto-camera` pushes in on each click or typing and pans across long quiet stretches. You write no motion.

- `at="click:2"` means the second click of the clip, `"type:1"` the first typing, `"last"` the last event. Use only numbers the task lists; a number that does not exist is reported.
- `dc-step-badge`, `dc-callout` and `dc-highlight` take positions in pixels of the 1920 by 1080 frame. Put them near a box from the events, not on top of the thing the viewer must see. For a position computed from the events, write an `x-*` part in sceneJs (`get_example` with `record` shows one).
- For your own camera use `<dc-camera events="$scene.events" moves='[{"kind":"pushIn","at":"click:1","from":2,"to":4.5,"scale":1.3}]'>`. Kinds: `pushIn`, `pan` (also `panTo`), `spotlight` (dims everything but the box), `follow`. Scale stays between 1.1 and 1.4. Keep it still for at least 0.6 s on the result.
- `dc-recorded-clip` takes the clip and its mask regions from the scene. Never set `mask-regions` on it: the masks cover password and token fields. Put the camera outside `dc-recorded-clip`, so the masks move with the picture.
- The clip must show the product doing something: typing, clicking, results appearing, a filter changing. If the clip is a static page, the scene fails.
- Add one to three short overlays. Keep text off the video except callouts and captions. The narration explains; the product proves it.
- Without events the task says so: use `dc-auto-camera` anyway (it makes one slow push in) and one caption.

### `faux` (staged product screen)

Build the actual product screen from Stageshow parts (`Window`, `Row`, `Card`, `Chip`, `Field`, `Button`, `Icon`, `Spinner`, `Meter`, `Badge`) inside `dc-stage-surface` (or `kit.StageSurface` in sceneJs) with the brand color as `accent`. Stageshow parts have no colors outside it.

- Start from an example: call `get_example` with `table`, `form` or `dashboard` (the closest to the product's screen), keep its structure and replace the labels, data and cursor positions. Draw the app at 1280 by 720 and scale it up (about 1.29) so it fills 86% of the frame and the text is 24 px or more.
- Make it alive with the helpers in `DC.kit`; use at least three: `useTyped` with `TextCaret` (a field fills), `useLoaded` with `Skeleton` (a loading phase of 0.5 to 1 s), `Stagger` (rows enter one after another), `usePress` or `useHover` (a button is pressed), `ToastIn` (a confirmation). At least three things must change over the scene. The hooks work inside a part made with `DC.component`.
- Fill tables with `kit.sampleRows(kind, n)` and `kit.sampleColumns(kind)` (kinds: packages, repos, projects, tickets, invoices, deployments, users, events) or with data of the product's own shape. Never write placeholder text: no lorem ipsum, no foo or bar, no "Item 1".
- Fill most of the frame with the product screen. Use a browser or app window, not floating text panels.
- Show at least two states: before and after a click, an empty list filling, a progress bar advancing, a filter changing, a row opening. Drive them from the frame number.
- `dc-zoom` `focus` is a point in the 1920 by 1080 frame in pixels (`[960,540]`) or fractions from 0 to 1 (`[0.5,0.5]`). Keep `scale` between 1.03 and 1.4. Never wrap the whole stage in anything that can move it off screen.
- Move the cursor with `dc-faux-cursor` (or `kit.FauxCursor`) to the real control, and move the camera with `dc-zoom` or a slow pan to the result. Do not leave a static screenshot on screen for the whole scene.
- Never use real names, emails or numbers.
- Do not use Stageshow's `Stage`, `Act` or its own cursor: they run on timers. Load the `stageshow` skill for the look and the parts.
- Do not use `dc-card` for a faux scene. Do not render a list of headings and captions. That is a slide, not the product.

### `card` (short opening, closing or one idea)

Draw it with one layout inside `dc-card-stage`: `dc-title-card`, `dc-stat-card` (one number), `dc-list-card` (3 to 5 short lines) or `dc-quote-card`. Pick the layout by name and fill its attributes; place nothing by pixel. Do not use the plain `dc-card`. A card is never a paragraph or a long feature list. If the scene is not an opening, a closing or a single idea, it must not be a card.

### Explainer scenes

When the brief's `look` is `explainer`, the user chose a text-led video. Still make it move: kinetic type, animated diagrams, code or data flowing between real component names, and UI fragments. Do not put paragraphs on screen. One idea per scene.

## Overlay kit

`dc-captions` (already added by `dc-scene-frame`), `dc-callout`, `dc-highlight`, `dc-step-badge`, `dc-auto-camera`, `dc-camera`, `dc-click-ripple`, `dc-cursor-trail`, `dc-zoom`, `dc-mask-box`, `dc-recorded-clip`, `dc-faux-cursor`, `dc-stage-surface`, `dc-scene-frame`. Cards: `dc-card-stage` with `dc-title-card`, `dc-stat-card`, `dc-list-card` or `dc-quote-card`.

## Workflow

1. `get_job` for the scene, the brand and the brief's `look`. If the task carries feedback text, change only what it asks.
2. For a `faux` scene, read the product source (`list_files`, `read_file`) or the `explore_url` output before writing. For a `record` scene, check with `list_artifacts` that the clip exists.
3. Write the whole scene and call `write_scene` with `sceneHtml`, optional `sceneJs` and optional `data`.
4. `write_scene` checks the scene at once (a syntax check of sceneJs and the HyperFrames lint). On errors it returns each one with file, line and message, and `fixesLeft`. Fix exactly those: do not re-plan, do not read more files. Call again with `patches` (`{file, find, replace}` edits to the last saved scene, each `find` matching once) or the whole corrected scene. The same goes for the style and layout findings `write_scene` returns after an ok. After three fixes the scene is marked `failed`.
5. On success the tool reports the scene is accepted. The system renders the still. Reply with the scene id when done.

## Safety

- No real credentials, emails, tokens, customer names or private URLs in the scene or `data`. `write_scene` refuses lines that look like secrets, code that uses the network (`fetch`, `XMLHttpRequest`, `import()`, `process`) and markup that loads files.
- You cannot accept a scene or make the final cut. The user does that in the page.
