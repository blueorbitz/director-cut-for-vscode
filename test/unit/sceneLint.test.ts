import { describe, expect, it } from 'vitest';
import { describeLint, lintScene } from '../../src/agent/sceneLint';

const rules = (code: string, kind: string): string[] => lintScene(code, { kind }).map((h) => h.rule);

const GOOD_CARD = `<dc-scene-frame>
  <dc-card-stage brand="$scene.brand">
    <dc-stat-card value="87%" label="Builds that pass"></dc-stat-card>
  </dc-card-stage>
</dc-scene-frame>`;

describe('card rules (R8.5)', () => {
  it('passes a card built from a layout inside dc-card-stage', () => {
    expect(rules(GOOD_CARD, 'card')).toEqual([]);
  });

  it('no-plain-card: the plain dc-card fails, dc-card-stage does not trip it', () => {
    const bad = `<dc-scene-frame><dc-card title="Hi" brand="$scene.brand"></dc-card></dc-scene-frame>`;
    expect(rules(bad, 'card')).toContain('no-plain-card');
    expect(rules(GOOD_CARD, 'card')).not.toContain('no-plain-card');
  });

  it('need-layout: no layout fails and says which to use', () => {
    const bad = `<dc-card-stage brand="$scene.brand"><div>Hello</div></dc-card-stage>`;
    const hits = lintScene(bad, { kind: 'card' });
    expect(hits.map((h) => h.rule)).toContain('need-layout');
    expect(hits.find((h) => h.rule === 'need-layout')?.message).toContain('dc-stat-card');
  });

  it('text-only: hand-built text fails, an icon or window in it does not', () => {
    expect(rules(`<dc-card-stage><h1>Hello</h1></dc-card-stage>`, 'card')).toContain('text-only');
    expect(rules(`<dc-card-stage><ss-icon name="check"></ss-icon></dc-card-stage>`, 'card')).not.toContain('text-only');
    expect(rules(GOOD_CARD, 'card')).not.toContain('text-only');
  });

  it('need-card-stage: a layout without dc-card-stage fails', () => {
    expect(rules(`<dc-stat-card value="1" label="x"></dc-stat-card>`, 'card')).toContain('need-card-stage');
    expect(rules(GOOD_CARD, 'card')).not.toContain('need-card-stage');
  });

  it('card-small-text: a font under 28 px fails and reports the line, in markup and in scene.js', () => {
    const bad = `<dc-card-stage>\n<dc-stat-card value="1" label="x"></dc-stat-card>\n<div style="font-size: 22px">small</div>\n</dc-card-stage>`;
    const hit = lintScene(bad, { kind: 'card' }).find((h) => h.rule === 'card-small-text');
    expect(hit?.line).toBe(3);
    expect(rules(bad.replace('22', '32'), 'card')).not.toContain('card-small-text');
    expect(rules(bad.replace('font-size: 22px', 'font-size: 2rem'), 'card')).not.toContain('card-small-text');
    const js = lintScene(GOOD_CARD, { kind: 'card' }, 'const a = 1;\nconst s = { fontSize: 20 };').find((h) => h.rule === 'card-small-text');
    expect(js).toMatchObject({ file: 'scene.js', line: 2 });
  });

  it('list-card-items: three to five items', () => {
    const list = (n: number) => `<dc-card-stage><dc-list-card title="T" items='${JSON.stringify(Array.from({ length: n }, (_, i) => ({ icon: 'check', text: `Point ${i}` })))}'></dc-list-card></dc-card-stage>`;
    expect(rules(list(2), 'card')).toContain('list-card-items');
    expect(rules(list(6), 'card')).toContain('list-card-items');
    expect(rules(list(4), 'card')).not.toContain('list-card-items');
    expect(rules(`<dc-card-stage><dc-list-card title="T" items='[nope'></dc-list-card></dc-card-stage>`, 'card')).toContain('list-card-items');
  });

  it('ignores markup inside comments', () => {
    const code = GOOD_CARD + `\n<!-- <dc-card title="x"></dc-card> <div style="font-size: 12px"></div> -->`;
    expect(rules(code, 'card')).toEqual([]);
    expect(lintScene(GOOD_CARD, { kind: 'card' }, '// const s = { fontSize: 12 };')).toEqual([]);
  });

  it('other kinds are not affected by the card rules', () => {
    expect(rules(`<dc-card title="x"></dc-card>`, 'faux')).not.toContain('no-plain-card');
    expect(rules(`<dc-card title="x"></dc-card>`, 'record')).not.toContain('no-plain-card');
  });
});

describe('describeLint', () => {
  it('writes one line per hit with the rule name and the file', () => {
    const text = describeLint(lintScene(`<dc-card title="x"></dc-card>`, { kind: 'card' }));
    expect(text.split('\n')[0]).toMatch(/^- \[no-plain-card\] scene\.html line 1: /);
  });
});

const GOOD_RECORD = `<dc-scene-frame>
  <dc-auto-camera>
    <dc-recorded-clip>
      <dc-step-badge n="1" at="click:1" events="$scene.events"></dc-step-badge>
      <dc-callout text="Pick it" x="100" y="100" from="1" to="3"></dc-callout>
    </dc-recorded-clip>
  </dc-auto-camera>
</dc-scene-frame>`;

describe('record rules (R7.5)', () => {
  const kind = 'record';
  it('passes a clip with dc-auto-camera, an overlay and the masks', () => {
    expect(rules(GOOD_RECORD, kind)).toEqual([]);
    expect(lintScene(GOOD_RECORD, { kind, events: { click: 2 } })).toEqual([]);
  });

  it('need-camera: a bare clip fails, dc-camera and dc-auto-camera both pass', () => {
    const bare = GOOD_RECORD.replace('<dc-auto-camera>', '<div>').replace('</dc-auto-camera>', '</div>');
    expect(rules(bare, kind)).toContain('need-camera');
    expect(rules(GOOD_RECORD.replaceAll('dc-auto-camera', 'dc-camera'), kind)).not.toContain('need-camera');
    expect(rules(GOOD_RECORD, kind)).not.toContain('need-camera');
  });

  it('need-annotation: no callout, step badge or highlight fails; any one passes', () => {
    const none = GOOD_RECORD.replace(/<dc-step-badge[^>]*><\/dc-step-badge>/, '').replace(/<dc-callout[^>]*><\/dc-callout>/, '');
    expect(rules(none, kind)).toContain('need-annotation');
    expect(rules(none.replace('</dc-recorded-clip>', '<dc-highlight box="[1,1,1,1]" from="0" to="1"></dc-highlight></dc-recorded-clip>'), kind)).not.toContain('need-annotation');
  });

  it('mask-removed: an empty mask-regions on the clip fails, the default keeps them', () => {
    const bad = GOOD_RECORD.replace('<dc-recorded-clip>', '<dc-recorded-clip mask-regions="[]">');
    expect(rules(bad, kind)).toContain('mask-removed');
    expect(rules(GOOD_RECORD, kind)).not.toContain('mask-removed');
  });

  it('bad-event-ref: a number beyond the clip fails and says how many there are', () => {
    const bad = GOOD_RECORD.replace('at="click:1"', 'at="click:5"');
    const hit = lintScene(bad, { kind, events: { click: 2 } }).find((h) => h.rule === 'bad-event-ref');
    expect(hit?.line).toBe(4);
    expect(hit?.message).toContain('has 2 click events');
    expect(lintScene(bad.replace('click:5', 'click:2'), { kind, events: { click: 2 } })).toEqual([]);
    // no events at all: say so and suggest a point
    expect(lintScene(GOOD_RECORD, { kind, events: {} }).find((h) => h.rule === 'bad-event-ref')?.message).toContain('aim at a point');
    // unknown events: refs are not checked
    expect(rules(bad, kind)).toEqual([]);
    expect(lintScene(GOOD_RECORD.replace('click:1', 'click:0'), { kind, events: { click: 2 } }).some((h) => h.rule === 'bad-event-ref')).toBe(true);
  });

  it('card and faux rules do not apply to record scenes', () => {
    expect(rules(GOOD_RECORD + '\n<dc-card title="x"></dc-card>', kind)).toEqual([]);
  });
});

const GOOD_FAUX = `import React from "react";
import { SceneFrame, StageSurface, FauxCursor, Skeleton, Stagger, TextCaret, ToastIn, sampleRows, useLoaded, useTyped, usePress, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  const { loading } = useLoaded(1);
  const typed = useTyped("billing", 2);
  const press = usePress(3);
  const rows = sampleRows("projects", 4);
  return (
    <SceneFrame scene={props}>
      <StageSurface accent={props.brand.color} width={1920} height={1080}>
        <div>{typed}<TextCaret /></div>
        {loading ? <Skeleton rows={4} /> : <Stagger from={1}>{rows.map((r) => <div key={r[0]} style={{ transform: "scale(" + (1 - press * 0.04) + ")" }}>{r[0]}</div>)}</Stagger>}
        <FauxCursor path={[{ t: 0, x: 10, y: 10 }]} />
      </StageSurface>
      <ToastIn from={4} to={6}>Saved</ToastIn>
    </SceneFrame>
  );
}`;

describe('faux rules (R6.2, R6.3)', () => {
  const kind = 'faux';
  it('passes a screen with live details, real data and changes over time', () => {
    expect(rules(GOOD_FAUX, kind)).toEqual([]);
  });

  it('placeholder-data: lorem, foo and Item 1 fail; real names pass; identifiers are not text', () => {
    for (const bad of ['Lorem ipsum dolor', 'foo', 'Item 3', 'John Doe', 'Sample text here']) {
      const hit = lintScene(GOOD_FAUX.replace('Saved', bad), { kind }).find((h) => h.rule === 'placeholder-data');
      expect(hit, bad).toBeTruthy();
      expect(hit?.message).toContain('sampleRows');
    }
    expect(rules(GOOD_FAUX.replace('Saved', 'Deploy started'), kind)).not.toContain('placeholder-data');
    expect(rules(GOOD_FAUX + '\nconst bar = 1; const foo = bar;', kind)).not.toContain('placeholder-data');
    expect(rules(GOOD_FAUX.replace('"billing"', '"Item 7"'), kind)).toContain('placeholder-data');
  });

  it('live-details: fewer than three families fails and names the ones left out; an unused import does not count', () => {
    const two = `import { SceneFrame, Skeleton, TextCaret, Stagger, ToastIn, usePress, useLoaded, useTyped } from "@dc/kit";
export default function Scene(props) {
  const { loading } = useLoaded(1);
  const typed = useTyped("billing", 2);
  return <SceneFrame scene={props}>{loading ? <Skeleton rows={3} /> : typed}<TextCaret /></SceneFrame>;
}`;
    const hit = lintScene(two, { kind }).find((h) => h.rule === 'live-details');
    expect(hit?.message).toContain('uses 2');
    expect(hit?.message).toContain('a toast (ToastIn)');
    expect(hit?.message).toContain('press or hover');
    expect(hit?.message).toContain('rows entering (Stagger)');
    expect(rules(two.replace('<TextCaret />', '<Stagger>{typed}</Stagger>'), kind)).not.toContain('live-details');
    expect(rules(GOOD_FAUX, kind)).not.toContain('live-details');
  });
  it('few-states: fewer than three changes fails; interpolate and time comparisons count', () => {
    const still = `import { SceneFrame, StageSurface } from "@dc/kit";\nexport default (p) => <SceneFrame scene={p}><StageSurface width={1} height={1}><div>Projects</div></StageSurface></SceneFrame>;`;
    const hit = lintScene(still, { kind }).find((h) => h.rule === 'few-states');
    expect(hit?.message).toContain('Only 0 things change');
    const withInterp = still + `\nconst a = interpolate(frame, [0, 10], [0, 1]); const b = interpolate(frame, [10, 20], [0, 1]);`;
    expect(lintScene(withInterp, { kind }).find((h) => h.rule === 'few-states')?.message).toContain('Only 2 things change');
    expect(rules(withInterp + `\nconst c = frame > 45;`, kind)).not.toContain('few-states');
    expect(rules(withInterp + `\nconst c = 1.5 < t;`, kind)).not.toContain('few-states');
  });

  it('card and record rules do not apply to faux scenes', () => {
    const r = rules(GOOD_FAUX, kind);
    for (const rule of ['no-plain-card', 'need-layout', 'need-camera', 'mask-removed']) expect(r).not.toContain(rule);
  });
});
