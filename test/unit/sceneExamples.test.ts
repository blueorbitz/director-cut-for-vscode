import { describe, expect, it } from 'vitest';
import { EXAMPLE_NAMES, SCENE_EXAMPLES } from '../../src/agent/prompts/examples';
import { lintScene } from '../../src/agent/sceneLint';
import { scanSceneCode } from '../../src/agent/sceneScan';
import { getExampleTool } from '../../src/agent/tools/sceneTools';
import type { ToolContext } from '../../src/agent/toolRegistry';
import type { ToolEnv } from '../../src/agent/tools/env';

const KIND: Record<string, string> = { table: 'faux', form: 'faux', dashboard: 'faux', record: 'record' };

describe('example scenes (R6.6)', () => {
  it('has table, form, dashboard and record', () => {
    expect(EXAMPLE_NAMES.sort()).toEqual(['dashboard', 'form', 'record', 'table']);
  });

  it.each(Object.keys(KIND))('%s: under 120 lines, safe to build, and follows every rule of its kind', (name) => {
    const code = SCENE_EXAMPLES[name] as string;
    expect(code.split('\n').length).toBeLessThan(120);
    expect(scanSceneCode(code).ok).toBe(true);
    expect(lintScene(code, { kind: KIND[name] as string, events: { click: 3, type: 1 } })).toEqual([]);
  });

  it('every example imports only what a scene may import', () => {
    for (const code of Object.values(SCENE_EXAMPLES)) {
      for (const m of code.matchAll(/from "([^"]+)"/g)) expect(['react', 'remotion', '@dc/kit', '@dc/stageshow']).toContain(m[1]);
    }
  });
});

describe('get_example', () => {
  const tool = getExampleTool({} as ToolEnv);
  const ctx = {} as ToolContext;

  it('is for the scene builder while a scene is built', () => {
    expect(tool.roles).toEqual(['scene-builder']);
    expect(tool.statuses).toEqual(['building']);
  });

  it('returns the source of the named example, with the instruction to adapt it', async () => {
    const text = await tool.handler({ name: 'table' }, ctx);
    expect(text).toContain('Example "table"');
    expect(text).toContain(SCENE_EXAMPLES.table as string);
    expect(await tool.handler({ name: 'record' }, ctx)).toContain('AutoCamera');
  });

  it('refuses a name that is not an example and does not echo a path', async () => {
    await expect(tool.handler({ name: '../../etc/passwd' }, ctx)).rejects.toThrow(/must be one of/);
    await expect(tool.handler({}, ctx)).rejects.toThrow(/must be one of/);
  });
});
