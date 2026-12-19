---
name: card
description: Write a short card scene (title, one number, a short list or a quote) by choosing one layout from the Director's Cut kit. Use when the scene kind is card.
---

# Card scenes

A card is a short opening, closing or one-idea scene. You do not place anything by pixel. You pick one layout by name, fill its props from the narration, and wrap it in `CardStage`. The layout draws the type, the icon or ring, and the motion.

## The file

```tsx
import React from "react";
import { SceneFrame, CardStage, StatCard, type SceneProps } from "@dc/kit";

export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      <CardStage brand={props.brand}>
        <StatCard value="87%" label="Builds that pass first try" delta="+12 points" note="Across the last 30 days" />
      </CardStage>
    </SceneFrame>
  );
}
```

Import only from `react`, `remotion`, `@dc/kit`. Use exactly one layout per scene.

## Layouts and props

- `TitleCard`: `{ title: string; subtitle?: string; eyebrow?: string }`. Opening or closing. Title up to 60 characters, subtitle up to 90.
- `StatCard`: `{ value: string; label: string; delta?: string; note?: string }`. One big number. A value like `"87%"` draws a ring, any other value draws a rising line. Label up to 40 characters.
- `ListCard`: `{ title: string; items: Array<{ icon: IconName; text: string }> }`. Three to five items, one short line each (up to 60 characters). `icon` is one of: `check`, `bolt`, `lock`, `star`, `heart`, `bell`, `mail`, `send`, `user`, `file`, `globe`, `calendar`, `clock`, `search`, `gear`, `home`, `play`, `wifi`, `archive`, `card`, `arrow`, `plus`.
- `QuoteCard`: `{ quote: string; by: string; role?: string }`. Quote up to 160 characters.

`CardStage` takes `look="dark"` for a dark card. Default is light. Text longer than the limit is cut with an ellipsis, so write short lines.

## Rules

- Do not use the plain `Card`. Do not add your own text or boxes around the layout.
- Use real facts from the brief, the narration or `props.data`. Never invent numbers; if the storyboard gives none, use a `TitleCard`.
- Never put a real name, email, key or token in a card. A `QuoteCard` needs a quote from the brief or the product; if there is none, do not use it.
- Call `get_job` for the scene and narration, write the whole file, call `write_scene`. Fix exactly the errors it returns.
