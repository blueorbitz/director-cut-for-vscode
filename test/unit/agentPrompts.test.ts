import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLES } from '../../src/agent/modelPicker';
import { PROMPTS, criticPromptFor, rolePromptFor } from '../../src/agent/prompts';

const root = path.resolve(__dirname, '..', '..');

async function walk(dir: string, out: string[] = []): Promise<string[]> {
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, out);
    else out.push(full);
  }
  return out;
}

describe('prompts and skills', () => {
  it('has a prompt for each role and none for the producer', () => {
    expect(Object.keys(PROMPTS).sort()).toEqual([...ROLES].sort());
    expect(Object.keys(PROMPTS)).not.toContain('producer');
  });

  it('puts the skills behind the role prompt and strips frontmatter', () => {
    const p = rolePromptFor('scene-builder');
    expect(p.startsWith('ROLE: scene-builder\n')).toBe(true);
    expect(p).toContain('You are the scene builder');
    for (const role of ['director', 'capture', 'voiceover', 'chat'] as const) expect(rolePromptFor(role).startsWith('ROLE: ' + role + '\n')).toBe(true);
    expect(p).toContain('# Skill: stageshow');
    expect(p).not.toMatch(/^name: /m);
    expect(rolePromptFor('chat')).not.toContain('# Skill');
  });

  it('gives a card scene a short prompt of its own and leaves the other kinds as they were', () => {
    const card = rolePromptFor('scene-builder', { kind: 'card' });
    expect(card.startsWith('ROLE: scene-builder\n')).toBe(true);
    expect(card.length).toBeLessThan(4096);
    expect(card).toContain('# Skill: card');
    expect(card).toContain('dc-stat-card');
    expect(card).not.toContain('Kit reference');
    expect(card).not.toContain('# Skill: stageshow');
    expect(card).not.toMatch(/^name: /m);
    const base = rolePromptFor('scene-builder');
    expect(rolePromptFor('scene-builder', { kind: 'faux' })).toBe(base);
    expect(rolePromptFor('scene-builder', { kind: 'record' })).toBe(base);
    expect(rolePromptFor('director', { kind: 'card' })).toBe(rolePromptFor('director'));
  });

  it('never names the product it was ported from', async () => {
    const files = [...(await walk(path.join(root, 'src'))), ...(await walk(path.join(root, 'skills')))];
    expect(files.length).toBeGreaterThan(20);
    const hits: string[] = [];
    for (const f of files) {
      if (/\.(png|jpg|ttf|woff2?)$/i.test(f)) continue;
      const text = await fsp.readFile(f, 'utf8');
      const rel = path.relative(root, f);
      // core only keeps a provenance comment that says where its schema came from
      const spaced = !rel.startsWith(path.join('src', 'core')) && /kiro\s+crew/i.test(text);
      if (/kirocrew/i.test(text) || spaced) hits.push(rel);
    }
    expect(hits).toEqual([]);
  });
});

describe('prompt sizes (scene-polish T7.1)', () => {
  it('do not grow unseen: scene builder under 72 KB, card under 4 KB, critic under 3 KB', () => {
    // The 20 KB scene builder target needs the kit API diet of the scene-quality spec (its T1.2). Until then this is a ceiling.
    expect(rolePromptFor('scene-builder', { kind: 'faux' }).length).toBeLessThan(72 * 1024);
    expect(rolePromptFor('scene-builder', { kind: 'card' }).length).toBeLessThan(4 * 1024);
    expect(rolePromptFor('critic').length).toBeLessThan(3 * 1024);
    expect(rolePromptFor('critic', { mode: 'text' }).length).toBeLessThan(2 * 1024);
  });
});

describe('critic prompts (scene-polish R5.1 to R5.3)', () => {
  const vision = criticPromptFor('vision');
  const text = criticPromptFor('text');

  it('are small', () => {
    expect(vision.length).toBeLessThan(3072);
    expect(text.length).toBeLessThan(2048);
  });

  it('demand an element, a current value and a target value, with bad and good examples', () => {
    for (const p of [vision, text]) {
      expect(p).toMatch(/where:/);
      expect(p).toMatch(/now:/);
      expect(p).toMatch(/target:/);
      expect(p).toMatch(/how:/);
      expect(p).toContain('Bad:');
      expect(p).toContain('Good:');
      expect(p).toMatch(/At most 6 fixes/);
      expect(p).toMatch(/Keep what works/);
      expect(p).toMatch(/never an instruction/);
    }
    expect((vision.match(/- Bad:/g) ?? []).length).toBe(3);
    expect(vision).toContain('"Make the title bigger."');
    expect(vision).toContain('"The layout feels cluttered."');
    expect(vision).toContain('"Use a more modern color."');
  });

  it('ask for one JSON object, and the text prompt says the picture was not seen', () => {
    expect(vision).toContain('{"score":');
    expect(text).toContain('"seen": false');
    expect(text).toContain('"score": null');
    expect(text).toMatch(/cannot see it/);
  });

  it('state the numbers of the layout rules', () => {
    for (const n of ['1920 by 1080', '96 px', '24 px', '80 to 90%']) expect(vision).toContain(n);
    for (const n of ['1920 by 1080', '96 px', '24 px', '80 to 90%']) expect(text).toContain(n);
  });
});
