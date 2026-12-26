import { describe, expect, it } from 'vitest';
import { EXAMPLE_NAMES, SCENE_EXAMPLES, SCENE_EXAMPLE_FILES } from '../../src/agent/prompts/examples';
import { lintScene } from '../../src/agent/sceneLint';
import { scanScene, scriptSyntaxIssues } from '../../src/agent/sceneScan';
import { getExampleTool } from '../../src/agent/tools/sceneTools';
import type { ToolContext } from '../../src/agent/toolRegistry';
import type { ToolEnv } from '../../src/agent/tools/env';

const KIND: Record<string, string> = { table: 'faux', form: 'faux', dashboard: 'faux', record: 'record' };

describe('example scenes (R6.6)', () => {
  it('has table, form, dashboard and record', () => {
    expect(EXAMPLE_NAMES.sort()).toEqual(['dashboard', 'form', 'record', 'table']);
  });

  it.each(Object.keys(KIND))('%s: under 120 lines, safe to build, and follows every rule of its kind', (name) => {
    const ex = SCENE_EXAMPLE_FILES[name];
    if (!ex) throw new Error(name);
    expect(ex.html.split('\n').length + ex.js.split('\n').length).toBeLessThan(120);
    const scan = scanScene(ex.html, ex.js);
    expect(scan, JSON.stringify(scan)).toMatchObject({ ok: true });
    expect(scriptSyntaxIssues(ex.js)).toEqual([]);
    expect(lintScene(ex.html, { kind: KIND[name] as string, events: { click: 3, type: 1 } }, ex.js)).toEqual([]);
  });

  it('no example uses React imports or Remotion', () => {
    for (const ex of Object.values(SCENE_EXAMPLE_FILES)) {
      expect(ex.js).not.toMatch(/^\s*import\b/m);
      expect(`${ex.html}${ex.js}`).not.toMatch(/remotion|@dc\/kit|Scene\.tsx/i);
    }
  });
});

describe('get_example', () => {
  const tool = getExampleTool({} as ToolEnv);
  const ctx = {} as ToolContext;

  it('is for the scene builder while a scene is built', () => {
    expect(tool.roles).toEqual(['scene-builder']);
    expect(tool.statuses).toEqual(['building', 'paused']);
  });

  it('returns both files of the named example, with the instruction to adapt it', async () => {
    const text = await tool.handler({ name: 'table' }, ctx);
    expect(text).toContain('Example "table"');
    expect(text).toContain(SCENE_EXAMPLES.table as string);
    expect(text).toContain('sceneHtml:');
    expect(text).toContain('sceneJs:');
    expect(await tool.handler({ name: 'record' }, ctx)).toContain('dc-auto-camera');
  });

  it('refuses a name that is not an example and does not echo a path', async () => {
    await expect(tool.handler({ name: '../../etc/passwd' }, ctx)).rejects.toThrow(/must be one of/);
    await expect(tool.handler({}, ctx)).rejects.toThrow(/must be one of/);
  });
});
