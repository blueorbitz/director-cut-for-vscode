---
name: card
description: Write a short card scene (title, one number, a short list or a quote) by choosing one layout from the Director's Cut kit. Use when the scene kind is card.
---

# Card scenes

A card is a short opening, closing or one-idea scene. You do not place anything by pixel. You pick one layout by name, fill its attributes from the narration, and wrap it in `dc-card-stage`. The layout draws the type, the icon or ring, and the motion.

## The scene

`scene.html`:

```html
<dc-scene-frame>
  <dc-card-stage brand="$scene.brand">
    <dc-stat-card value="87%" label="Builds that pass first try" delta="+12 points" note="Across the last 30 days"></dc-stat-card>
  </dc-card-stage>
</dc-scene-frame>
```

A card needs no `scene.js`. Use exactly one layout per scene. Attribute values that are lists are JSON in single quotes.

## Layouts and attributes

- `dc-title-card`: `title`, `subtitle`, `eyebrow`. Opening or closing. Title up to 60 characters, subtitle up to 90.
- `dc-stat-card`: `value`, `label`, `delta`, `note`. One big number. A value like `"87%"` draws a ring, any other value draws a rising line. Label up to 40 characters.
- `dc-list-card`: `title`, `items='[{"icon":"check","text":"Fast"}, ...]'`. Three to five items, one short line each (up to 60 characters). `icon` is one of: `check`, `bolt`, `lock`, `star`, `heart`, `bell`, `mail`, `send`, `user`, `file`, `globe`, `calendar`, `clock`, `search`, `gear`, `home`, `play`, `wifi`, `archive`, `card`, `arrow`, `plus`.
- `dc-quote-card`: `quote`, `by`, `role`. Quote up to 160 characters.

`dc-card-stage` takes `look="dark"` for a dark card. Default is light. Text longer than the limit is cut with an ellipsis, so write short lines.

## Rules

- Do not use the plain `dc-card`. Do not add your own text or boxes around the layout.
- Use real facts from the brief, the narration or the scene data (`$data.name`). Never invent numbers; if the storyboard gives none, use a `dc-title-card`.
- Never put a real name, email, key or token in a card. A `dc-quote-card` needs a quote from the brief or the product; if there is none, do not use it.
- Call `get_job` for the scene and narration, write the whole scene, call `write_scene`. Fix exactly the errors it returns.
