import { describe, expect, it } from 'vitest';
import { parseConfigText } from '../../src/core/config';
import { configSpans, samePath, storyboardSpans } from '../../src/ui/diagnosticsModel';

describe('config diagnostics mapping', () => {
  it('maps config errors to a span on the offending value', () => {
    const text = 'folder: .director-cut\ndefaults:\n  lengthSeconds: 5\n';
    const loaded = parseConfigText(text, '/ws');
    const spans = configSpans(loaded.diagnostics, text);
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({ severity: 'error', startLine: 2, endLine: 2 });
    expect(text.split('\n')[2]?.slice(spans[0]!.startColumn, spans[0]!.endColumn)).toBe('5');
  });

  it('maps unknown keys to warnings on the key', () => {
    const text = 'folder: .x\nbogus: 1\n';
    const spans = configSpans(parseConfigText(text, '/ws').diagnostics, text);
    expect(spans[0]).toMatchObject({ severity: 'warning', startLine: 1, startColumn: 0 });
    expect(text.split('\n')[1]?.slice(spans[0]!.startColumn, spans[0]!.endColumn)).toBe('bogus');
  });

  it('maps YAML syntax errors', () => {
    const text = 'folder: [unclosed\n';
    const spans = configSpans(parseConfigText(text, '/ws').diagnostics, text);
    expect(spans.length).toBeGreaterThan(0);
    expect(spans[0]?.severity).toBe('error');
  });

  it('never produces a span outside the document', () => {
    const spans = configSpans([{ severity: 'error', message: 'x', line: 99, column: 99, path: '' }], 'a: 1\n');
    expect(spans[0]!.startLine).toBeLessThanOrEqual(1);
    expect(spans[0]!.endColumn).toBeGreaterThan(spans[0]!.startColumn);
  });
});

describe('storyboard diagnostics', () => {
  const good = {
    version: 1,
    by: 'crew',
    at: '2026-01-01T00:00:00.000Z',
    summary: 's',
    scenes: [1, 2, 3].map((i) => ({ id: `s${i}`, title: `T${i}`, kind: 'faux', seconds: 10, narration: 'n' }))
  };

  it('is clean for a valid storyboard', () => {
    expect(storyboardSpans(JSON.stringify(good, null, 2))).toEqual([]);
  });

  it('reports invalid JSON with a position', () => {
    const spans = storyboardSpans('{\n  "version": 1,\n  oops\n}');
    expect(spans).toHaveLength(1);
    expect(spans[0]?.message).toContain('Not valid JSON');
  });

  it('points a schema error at the scene that has it', () => {
    const bad = structuredClone(good);
    (bad.scenes[1] as { seconds: unknown }).seconds = 'ten';
    const text = JSON.stringify(bad, null, 2);
    const spans = storyboardSpans(text);
    expect(spans).toHaveLength(1);
    expect(text.split('\n')[spans[0]!.startLine]).toContain('"s2"');
  });
});

describe('samePath', () => {
  it('ignores case and drive-letter case on Windows only', () => {
    expect(samePath('C:\\Ws\\a.yaml', 'c:\\ws\\A.yaml', 'win32')).toBe(true);
    expect(samePath('/ws/a', '/ws/A', 'linux')).toBe(false);
    expect(samePath('/ws/x/../a', '/ws/a', 'linux')).toBe(true);
  });
});
