import { describe, expect, it } from 'vitest';
import { DATASETS, sampleColumns, sampleRows, type SampleKind } from '../../remotion/src/kit/sampleData';

const KINDS = Object.keys(DATASETS) as SampleKind[];
const PLACEHOLDER = /lorem|ipsum|\bfoo\b|\bbar\b|\bbaz\b|john doe|jane doe|\bitem \d|sample text|\btest \d|asdf/i;

describe('sample data sets (R6.2)', () => {
  it('has the eight kinds', () => {
    expect(KINDS.sort()).toEqual(['deployments', 'events', 'invoices', 'packages', 'projects', 'repos', 'tickets', 'users']);
  });

  it.each(KINDS)('%s: at least 14 rows, every row has every column, no empty cell', (kind) => {
    const set = DATASETS[kind];
    expect(set.rows.length).toBeGreaterThanOrEqual(14);
    expect(set.columns.length).toBeGreaterThanOrEqual(4);
    for (const row of set.rows) {
      expect(row).toHaveLength(set.columns.length);
      for (const cell of row) expect(cell.trim().length).toBeGreaterThan(0);
    }
  });

  it.each(KINDS)('%s: mixed lengths, repeated statuses but no repeated rows, no placeholder text', (kind) => {
    const { rows } = DATASETS[kind];
    const lengths = new Set(rows.map((r) => r.join('').length));
    expect(lengths.size).toBeGreaterThanOrEqual(5);
    expect(new Set(rows.map((r) => r.join('|'))).size).toBe(rows.length);
    const statusCol = rows.map((r) => r[r.length - 2]);
    expect(new Set(statusCol).size).toBeGreaterThanOrEqual(2);
    for (const row of rows) for (const cell of row) expect(cell, cell).not.toMatch(PLACEHOLDER);
  });

  it('uses only invented people and example addresses', () => {
    for (const row of DATASETS.users.rows) expect(row[1]).toMatch(/@example\.com$/);
    const text = JSON.stringify(DATASETS);
    expect(text).not.toMatch(/@(?!example\.com)[a-z0-9-]+\.(com|org|net|io)/i);
    expect(text).not.toMatch(/\b(sk|pk|ghp|xox[bp])[-_][a-z0-9]{8,}/i);
  });

  it('sampleRows is the same every time, wraps round, and hands out copies', () => {
    const a = sampleRows('packages', 5);
    expect(a).toEqual(sampleRows('packages', 5));
    expect(a[0]).toEqual(DATASETS.packages.rows[0]);
    expect(sampleRows('packages', 3, 2)[0]).toEqual(DATASETS.packages.rows[2]);
    const n = DATASETS.packages.rows.length;
    expect(sampleRows('packages', 3, n - 1).map((r) => r[0])).toEqual([DATASETS.packages.rows[n - 1]?.[0], DATASETS.packages.rows[0]?.[0], DATASETS.packages.rows[1]?.[0]]);
    expect(sampleRows('packages', 20)).toHaveLength(20);
    expect(sampleRows('packages', 0)).toEqual([]);
    expect(sampleRows('packages', -2)).toEqual([]);
    (a[0] as string[])[0] = 'changed';
    expect(DATASETS.packages.rows[0]?.[0]).toBe('@acme/ui-kit');
  });

  it('sampleColumns returns the headers as a copy', () => {
    const cols = sampleColumns('tickets');
    expect(cols).toEqual(['Ticket', 'Title', 'Assignee', 'Priority', 'Status']);
    cols.push('x');
    expect(sampleColumns('tickets')).toHaveLength(5);
  });
});
