import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { Orchestrator } from '../../src/app/orchestrator';
import { GOOD_SCENE, autoPilot } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';

function make() {
  const h = makeHarness();
  const ctx = createAppContext(h.deps, h.options);
  return { h, orch: new Orchestrator(ctx) };
}

const cardScenes = (n: number) => fauxScenes(n).map((s) => ({ ...s, kind: 'card' as const }));

const GOOD_CARD = `import React from "react";
import { SceneFrame, CardStage, TitleCard, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  return (<SceneFrame scene={props}><CardStage brand={props.brand}><TitleCard title="Hello" /></CardStage></SceneFrame>);
}`;

function toolResults(h: ReturnType<typeof make>['h']): string[] {
  return h.client.calls.flatMap((c) => c.messages.flatMap((m) => m.parts.map((p) => (p.type === 'toolResult' ? p.text : ''))));
}

describe('style rules in write_scene (scene-polish R8.5)', () => {
  it('tells the builder which rule a card breaks, keeps the scene, and uses the card prompt', async () => {
    const t = make();
    autoPilot(t.h.client, { sceneTsx: () => GOOD_SCENE });
    const id = await jobBuilding(t.h, cardScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    // GOOD_SCENE is not built from a card layout: style hits, not a failure. The scene is kept.
    expect(state.scenes.s1?.status).toBe('ready');
    const texts = toolResults(t.h).join('\n');
    expect(texts).toMatch(/ok: Scene\.tsx passes the type check, but it breaks \d+ style rules? \(round 1 of 2\)/);
    expect(state.scenes.s3?.status).toBe('ready');
    expect(texts).toContain('[need-layout]');
    expect(texts).toContain('[need-card-stage]');
    const first = t.h.client.calls.map((_, i) => t.h.client.firstPrompt(i)).find((p) => p.startsWith('ROLE: scene-builder\n')) ?? '';
    expect(first).toContain('# Skill: card');
    expect(first).not.toContain('# Skill: stageshow');
  });

  it('a card that follows the rules gets a plain ok', async () => {
    const t = make();
    autoPilot(t.h.client, { sceneTsx: () => GOOD_CARD });
    const id = await jobBuilding(t.h, cardScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('ready');
    const texts = toolResults(t.h).join('\n');
    expect(texts).toContain('ok: Scene.tsx passes the type check.');
    expect(texts).not.toContain('style rule');
  });

  it('faux scenes are not touched by the card rules', async () => {
    const t = make();
    autoPilot(t.h.client, { sceneTsx: () => GOOD_SCENE });
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    expect(toolResults(t.h).join('\n')).not.toContain('[need-layout]');
  });
});
