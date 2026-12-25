// The status bar shows icons only. The words are in the tooltip.
import { describe, expect, it } from 'vitest';
import { jobStatusText, statusBarText } from '../../src/ui/statusBarText';
import { KIT_API, rolePromptFor } from '../../src/agent/prompts';

describe('status bar is short', () => {
  it('model item: one icon, a warning icon when there is no model, the name only in the tooltip', () => {
    const picked = statusBarText({ source: 'picked', model: 'Claude Sonnet', vendor: 'bedrock' });
    expect(picked.text).toBe('$(sparkle)');
    expect(picked.tooltip).toContain('Claude Sonnet (bedrock)');
    expect(statusBarText({ source: 'default', label: 'copilot/gpt-4.1' }).tooltip).toContain('copilot/gpt-4.1 (default');
    expect(statusBarText({ source: 'none' }).text).toBe('$(sparkle)$(warning)');
  });
  it('job item: one icon per state, no title', () => {
    expect(jobStatusText(true, false)).toBe('$(sync~spin)');
    expect(jobStatusText(false, true)).toBe('$(warning)');
    expect(jobStatusText(false, false)).toBe('$(device-camera-video)');
  });
});

describe('scene builder gets the kit reference', () => {
  it('lists the exact props of the parts it uses most', () => {
    for (const name of ['<dc-scene-frame> (DC.kit.SceneFrame) attributes:', '<dc-stage-surface> (DC.kit.StageSurface) attributes:', '<dc-faux-cursor> (DC.kit.FauxCursor) attributes:', '<ss-window> (DC.stageshow.Window) attributes:', '<ss-row> (DC.stageshow.Row) attributes:', '<ss-button> (DC.stageshow.Button) attributes:']) expect(KIT_API).toContain(name);
    expect(KIT_API).toContain('path: CursorKey[]');
    expect(rolePromptFor('scene-builder')).toContain('# Kit reference');
    expect(rolePromptFor('director')).not.toContain('# Kit reference');
  });
});