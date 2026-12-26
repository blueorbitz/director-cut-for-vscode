import { describe, expect, it } from 'vitest';
import { parseReasoning, reasoningOf, reasoningOptions } from '../../src/core/reasoning';

describe('thinking effort per model', () => {
  const raw = { 'bedrock/kimi': 'high', 'copilot/gpt': 'off', bad: 'high', 'x/y': 'extreme' };
  it('keeps only valid entries', () => {
    expect(parseReasoning(raw)).toEqual({ 'bedrock/kimi': 'high', 'copilot/gpt': 'off' });
    expect(parseReasoning(undefined)).toEqual({});
  });
  it('sends nothing for off or a model with no entry', () => {
    expect(reasoningOf(raw, { vendor: 'bedrock', id: 'kimi' })).toBe('high');
    expect(reasoningOf(raw, { vendor: 'copilot', id: 'gpt' })).toBeUndefined();
    expect(reasoningOf(raw, { vendor: 'other', id: 'm' })).toBeUndefined();
  });
  it('writes both common option names', () => {
    expect(reasoningOptions('medium')).toEqual({ reasoning_effort: 'medium', reasoningEffort: 'medium' });
    expect(reasoningOptions(undefined)).toEqual({});
  });
});
