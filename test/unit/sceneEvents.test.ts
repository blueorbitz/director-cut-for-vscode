import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { Orchestrator } from '../../src/app/orchestrator';
import type { Scene } from '../../src/core/schemas';
import { GOOD_SCENE, autoPilot } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import { makeBrief } from '../helpers/fixtures';

function make() {
  const h = makeHarness();
  const ctx = createAppContext(h.deps, h.options);
  return { h, orch: new Orchestrator(ctx) };
}

const recordScene = (id: string): Scene => ({
  id,
  title: `Record ${id}`,
  kind: 'record',
  seconds: 8,
  narration: 'Show the list.',
  url: 'http://localhost:3000/',
  steps: [{ action: 'goto', url: 'http://localhost:3000/' }, { action: 'click', selector: '#go' }]
});

const withApp = () => makeBrief({ source: { type: 'none', value: '' }, run: { mode: 'task', task: 'dev' } });
const fillers = (n: number): Scene[] => fauxScenes(n).map((s, i) => ({ ...s, id: `f${i}` }));

const taskOf = (h: ReturnType<typeof make>['h'], role: string): string[] =>
  h.client.calls.map((_, i) => h.client.firstPrompt(i)).filter((p) => p.startsWith(`ROLE: ${role}\n`));

describe('clip events for a record scene (scene-polish R7.2, R7.4, R7.8)', () => {
  it('writes frame-pixel events to props.json and lists them in the builder task, without secret fields', async () => {
    const t = make();
    t.h.ports.captureEvents = {
      version: 1,
      viewport: { width: 960, height: 540 },
      events: [
        { t: 0.1, action: 'goto', selector: null, bbox: null, url: 'http://localhost:3000/' },
        { t: 1.6, action: 'click', selector: '#go', bbox: { x: 480, y: 270, width: 60, height: 30 } },
        { t: 2.5, action: 'refused', selector: '#pw', bbox: { x: 1, y: 1, width: 50, height: 20 }, reason: 'secret field' },
        { t: 3, action: 'end' }
      ]
    };
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, [recordScene('r1'), ...fillers(2)], withApp());
    t.orch.start(id);
    await t.orch.whenIdle();
    const props = JSON.parse(await fsp.readFile(path.join(t.h.store.sceneDir(id, 'r1', 1), 'props.json'), 'utf8'));
    expect(props.events).toEqual([
      { t: 0.1, action: 'goto' },
      { t: 1.6, action: 'click', selector: '#go', box: [960, 540, 120, 60], center: [1020, 570] }
    ]);
    const prompts = taskOf(t.h, 'scene-builder').join('\n');
    expect(prompts).toContain('1.6s click [960,540,120,60] "#go"');
    expect(prompts).not.toContain('#pw');
    // a faux scene gets no events section
    const faux = await fsp.readFile(path.join(t.h.store.sceneDir(id, 'f0', 1), 'props.json'), 'utf8');
    expect(JSON.parse(faux).events).toBeUndefined();
  });

  it('tells the builder about an event ref the clip does not have', async () => {
    const t = make();
    t.h.ports.captureEvents = { viewport: { width: 1920, height: 1080 }, events: [{ t: 1.6, action: 'click', selector: '#go', bbox: { x: 480, y: 270, width: 60, height: 30 } }] };
    const code = `import React from "react";
import { AutoCamera, Callout, RecordedClip, SceneFrame, StepBadge, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  return (<SceneFrame scene={props}><AutoCamera events={props.events}><RecordedClip src={props.clip!} maskRegions={props.maskRegions}>
    <StepBadge n={1} at="click:3" events={props.events} /><Callout text="x" x={1} y={1} from={0} to={1} />
  </RecordedClip></AutoCamera></SceneFrame>);
}`;
    autoPilot(t.h.client, { sceneTsx: (sceneId) => (sceneId === 'r1' ? code : GOOD_SCENE) });
    const id = await jobBuilding(t.h, [recordScene('r1'), ...fillers(2)], withApp());
    t.orch.start(id);
    await t.orch.whenIdle();
    const texts = t.h.client.calls.flatMap((c) => c.messages.flatMap((m) => m.parts.map((p) => (p.type === 'toolResult' ? p.text : '')))).join('\n');
    expect(texts).toContain('[bad-event-ref] line 5: "click:3" is not in the clip: it has 1 click event.');
  });

  it('says so when the clip has no usable events', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, [recordScene('r1'), ...fillers(2)], withApp());
    t.orch.start(id);
    await t.orch.whenIdle();
    const props = JSON.parse(await fsp.readFile(path.join(t.h.store.sceneDir(id, 'r1', 1), 'props.json'), 'utf8'));
    expect(props.events).toBeUndefined();
    expect(taskOf(t.h, 'scene-builder').join('\n')).toContain('no usable events');
  });
});
