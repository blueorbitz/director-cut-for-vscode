import { describe, expect, it } from 'vitest';
import { describeLint, lintScene } from '../../src/agent/sceneLint';

const rules = (code: string, kind: string): string[] => lintScene(code, { kind }).map((h) => h.rule);

const GOOD_CARD = `import React from "react";
import { SceneFrame, CardStage, StatCard, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      <CardStage brand={props.brand}>
        <StatCard value="87%" label="Builds that pass" />
      </CardStage>
    </SceneFrame>
  );
}`;

describe('card rules (R8.5)', () => {
  it('passes a card built from a layout inside CardStage', () => {
    expect(rules(GOOD_CARD, 'card')).toEqual([]);
  });

  it('no-plain-card: the plain Card fails, CardStage does not trip it', () => {
    const bad = `import { SceneFrame, Card } from "@dc/kit";\nexport default (p) => <SceneFrame scene={p}><Card title="Hi" brand={p.brand} /></SceneFrame>;`;
    expect(rules(bad, 'card')).toContain('no-plain-card');
    expect(rules(GOOD_CARD, 'card')).not.toContain('no-plain-card');
  });

  it('need-layout: no layout fails and says which to use', () => {
    const bad = `<CardStage brand={b}><div>Hello</div></CardStage>`;
    const hits = lintScene(bad, { kind: 'card' });
    expect(hits.map((h) => h.rule)).toContain('need-layout');
    expect(hits.find((h) => h.rule === 'need-layout')?.message).toContain('StatCard');
  });

  it('text-only: hand-built text fails, an Icon or Window in it does not', () => {
    expect(rules(`<CardStage brand={b}><h1>Hello</h1></CardStage>`, 'card')).toContain('text-only');
    expect(rules(`<CardStage brand={b}><Icon name="check" /></CardStage>`, 'card')).not.toContain('text-only');
    expect(rules(GOOD_CARD, 'card')).not.toContain('text-only');
  });

  it('need-card-stage: a layout without CardStage fails', () => {
    expect(rules(`<StatCard value="1" label="x" />`, 'card')).toContain('need-card-stage');
    expect(rules(GOOD_CARD, 'card')).not.toContain('need-card-stage');
  });

  it('card-small-text: a font under 28 px fails and reports the line', () => {
    const bad = `<CardStage brand={b}>\n<StatCard value="1" label="x" />\n<div style={{ fontSize: 22 }}>small</div>\n</CardStage>`;
    const hit = lintScene(bad, { kind: 'card' }).find((h) => h.rule === 'card-small-text');
    expect(hit?.line).toBe(3);
    expect(rules(bad.replace('22', '32'), 'card')).not.toContain('card-small-text');
    expect(rules(bad.replace('fontSize: 22', 'fontSize: "2rem"'), 'card')).not.toContain('card-small-text');
  });

  it('ignores code inside comments', () => {
    const code = GOOD_CARD + `\n// <Card title="x" />\n/* fontSize: 12 */`;
    expect(rules(code, 'card')).toEqual([]);
  });

  it('other kinds are not affected by the card rules', () => {
    expect(rules(`<Card title="x" brand={b} />`, 'faux')).not.toContain('no-plain-card');
    expect(rules(`<Card title="x" brand={b} />`, 'record')).not.toContain('no-plain-card');
  });
});

describe('describeLint', () => {
  it('writes one line per hit with the rule name', () => {
    const text = describeLint(lintScene(`<Card title="x" />`, { kind: 'card' }));
    expect(text.split('\n')[0]).toMatch(/^- \[no-plain-card\] line 1: /);
  });
});

const GOOD_RECORD = `import React from "react";
import { AutoCamera, Callout, RecordedClip, SceneFrame, StepBadge, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      <AutoCamera events={props.events}>
        <RecordedClip src={props.clip!} maskRegions={props.maskRegions}>
          <StepBadge n={1} at="click:1" events={props.events} />
          <Callout text="Pick it" x={100} y={100} from={1} to={3} />
        </RecordedClip>
      </AutoCamera>
    </SceneFrame>
  );
}`;

describe('record rules (R7.5)', () => {
  const kind = 'record';
  it('passes a clip with AutoCamera, an overlay and the masks', () => {
    expect(rules(GOOD_RECORD, kind)).toEqual([]);
    expect(lintScene(GOOD_RECORD, { kind, events: { click: 2 } })).toEqual([]);
  });

  it('need-camera: a bare clip fails, Camera and AutoCamera both pass', () => {
    const bare = GOOD_RECORD.replace('<AutoCamera events={props.events}>', '<div>').replace('</AutoCamera>', '</div>');
    expect(rules(bare, kind)).toContain('need-camera');
    expect(rules(GOOD_RECORD.replaceAll('AutoCamera', 'Camera'), kind)).not.toContain('need-camera');
    expect(rules(GOOD_RECORD, kind)).not.toContain('need-camera');
  });

  it('need-annotation: no Callout, StepBadge or Highlight fails; any one passes', () => {
    const none = GOOD_RECORD.replace(/<StepBadge[^>]*\/>/, '').replace(/<Callout[^>]*\/>/, '');
    expect(rules(none, kind)).toContain('need-annotation');
    expect(rules(none.replace('</RecordedClip>', '<Highlight x={1} y={1} w={1} h={1} from={0} to={1} /></RecordedClip>'), kind)).not.toContain('need-annotation');
  });

  it('mask-removed: RecordedClip without maskRegions fails', () => {
    const bad = GOOD_RECORD.replace(' maskRegions={props.maskRegions}', '');
    expect(rules(bad, kind)).toContain('mask-removed');
    expect(rules(GOOD_RECORD, kind)).not.toContain('mask-removed');
  });

  it('bad-event-ref: a number beyond the clip fails and says how many there are', () => {
    const bad = GOOD_RECORD.replace('at="click:1"', 'at="click:5"');
    const hit = lintScene(bad, { kind, events: { click: 2 } }).find((h) => h.rule === 'bad-event-ref');
    expect(hit?.line).toBe(8);
    expect(hit?.message).toContain('has 2 click events');
    expect(lintScene(bad.replace('click:5', 'click:2'), { kind, events: { click: 2 } })).toEqual([]);
    // no events at all: say so and suggest a point
    expect(lintScene(GOOD_RECORD, { kind, events: {} }).find((h) => h.rule === 'bad-event-ref')?.message).toContain('aim at a point');
    // unknown events: refs are not checked
    expect(rules(bad, kind)).toEqual([]);
    expect(lintScene(GOOD_RECORD.replace('click:1', 'click:0'), { kind, events: { click: 2 } }).some((h) => h.rule === 'bad-event-ref')).toBe(true);
  });

  it('card and faux rules do not apply to record scenes', () => {
    expect(rules(GOOD_RECORD + '\n<Card title="x" />', kind)).toEqual([]);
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
