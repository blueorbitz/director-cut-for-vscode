import { describe, expect, it } from 'vitest';
import { groupByVendor, providerLabel } from '../../src/ui/providerGroups';
import { makeModel } from '../helpers/fakeModel';

describe('provider groups', () => {
  it('groups models by vendor, vendors in name order, models in list order', () => {
    const a = makeModel({ id: 'a', vendor: 'copilot' });
    const b = makeModel({ id: 'b', vendor: 'bedrock' });
    const c = makeModel({ id: 'c', vendor: 'copilot' });
    expect(groupByVendor([a, b, c])).toEqual([
      { vendor: 'bedrock', models: [b] },
      { vendor: 'copilot', models: [a, c] }
    ]);
    expect(groupByVendor([])).toEqual([]);
  });

  it('names a provider from its vendor id', () => {
    expect(providerLabel('copilot')).toBe('Copilot');
    expect(providerLabel('')).toBe('Unknown');
  });
});
