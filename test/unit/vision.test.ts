import { describe, expect, it } from 'vitest';
import type { ChatModel } from '../../src/agent/modelClient';
import { nextVisionOverride, visionKey, visionOf } from '../../src/core/vision';
import { parseVisionOverride, readSceneSettings } from '../../src/ui/sceneSettings';

const model = (over: Partial<ChatModel> = {}): ChatModel => ({ id: 'gpt-4o', vendor: 'copilot', name: 'GPT-4o', maxInputTokens: 100000, toolCalling: true, ...over });

describe('visionOf (scene-quality R8.8, scene-polish R4)', () => {
  it('follows the model\'s own imageInput', () => {
    expect(visionOf(model({ imageInput: true }))).toBe('vision');
    expect(visionOf(model({ imageInput: false }))).toBe('none');
  });

  it('a model that says nothing is unknown, whatever its name says', () => {
    expect(visionOf(model())).toBe('unknown');
    expect(visionOf(model({ id: 'llava-vision-pro', name: 'Vision Pro Max', family: 'vision' }))).toBe('unknown');
  });

  it('the setting wins over the model, both ways, and only for that model', () => {
    const o = { 'copilot/gpt-4o': false, 'other/x': true };
    expect(visionOf(model({ imageInput: true }), o)).toBe('none');
    expect(visionOf(model({ id: 'x', vendor: 'other' }), o)).toBe('vision');
    expect(visionOf(model({ id: 'y', vendor: 'other', imageInput: false }), o)).toBe('none');
  });

  it('keys a model as vendor/id', () => {
    expect(visionKey({ vendor: 'copilot', id: 'gpt-4o' })).toBe('copilot/gpt-4o');
  });
});

describe('parseVisionOverride', () => {
  it('keeps vendor/id keys with a boolean and drops everything else', () => {
    expect(parseVisionOverride({ 'copilot/gpt-4o': true, 'a/b/c': false, nokey: true, 'x/y': 'yes', 'p/q': 1 })).toEqual({ 'copilot/gpt-4o': true, 'a/b/c': false });
    expect(parseVisionOverride(undefined)).toEqual({});
    expect(parseVisionOverride('x')).toEqual({});
    expect(parseVisionOverride(null)).toEqual({});
  });
});

describe('readSceneSettings (R9.1)', () => {
  const from = (o: Record<string, unknown>) => readSceneSettings((k) => o[k]);

  it('has the defaults: checks on, critic on, loop off, 6 calls', () => {
    expect(from({})).toEqual({ layoutChecks: true, critic: { enabled: true, autoLoop: false, maxCallsPerJob: 6 }, visionOverride: {} });
  });

  it('reads each setting and ignores a value of the wrong type', () => {
    const s = from({ 'scene.layoutChecks': false, 'critic.enabled': false, 'critic.autoLoop': true, 'critic.maxCallsPerJob': 3, 'model.visionOverride': { 'a/b': true } });
    expect(s).toEqual({ layoutChecks: false, critic: { enabled: false, autoLoop: true, maxCallsPerJob: 3 }, visionOverride: { 'a/b': true } });
    expect(from({ 'scene.layoutChecks': 'no', 'critic.autoLoop': 1, 'critic.maxCallsPerJob': 'many' })).toEqual(from({}));
  });

  it('keeps the call limit between 1 and 20', () => {
    expect(from({ 'critic.maxCallsPerJob': 0 }).critic.maxCallsPerJob).toBe(1);
    expect(from({ 'critic.maxCallsPerJob': 99 }).critic.maxCallsPerJob).toBe(20);
    expect(from({ 'critic.maxCallsPerJob': 4.9 }).critic.maxCallsPerJob).toBe(4);
  });
});

describe('the label button on a model row', () => {
  it('goes vision, no vision, then back to what the model says', () => {
    expect(nextVisionOverride(undefined)).toBe(true);
    expect(nextVisionOverride(true)).toBe(false);
    expect(nextVisionOverride(false)).toBeUndefined();
  });
});
