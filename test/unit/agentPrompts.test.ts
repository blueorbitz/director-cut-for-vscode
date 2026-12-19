import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLES } from '../../src/agent/modelPicker';
import { PROMPTS, rolePromptFor } from '../../src/agent/prompts';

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
    expect(card).toContain('StatCard');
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