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
    expect(rules(`<Card title="x" brand={b} />`, 'faux')).toEqual([]);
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
