// Manifest gaps (D-8, D-12, A-21, D-6): the package.json contributes what the code needs.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { shouldSuggestYaml } from '../../src/ui/yamlHintModel';

interface Pkg {
  activationEvents: string[];
  capabilities: { virtualWorkspaces?: { supported: boolean | string }; untrustedWorkspaces: { supported: string } };
  contributes: {
    commands: Array<{ command: string }>;
    menus: { commandPalette: Array<{ command: string; when: string }> };
    configuration: { properties: Record<string, { scope?: string }> };
  };
}

async function pkg(): Promise<Pkg> {
  return JSON.parse(await fsp.readFile(path.resolve('package.json'), 'utf8')) as Pkg;
}

describe('manifest', () => {
  it('every command except Show Log has a Command Palette condition, and job commands need a job', async () => {
    const p = await pkg();
    const when = new Map(p.contributes.menus.commandPalette.map((e) => [e.command, e.when]));
    const missing = p.contributes.commands.map((c) => c.command).filter((c) => !when.has(c) && c !== 'directorsCut.showLog');
    expect(missing).toEqual([]);
    for (const id of ['pause', 'resume', 'cancel', 'confirmStoryboard', 'acceptScene', 'rebuildScene', 'makeFinalCut', 'deleteJob', 'openStoryboardEditor', 'revealJobFolder', 'revealOutput']) {
      expect(when.get(`directorsCut.${id}`), id).toBe('directorsCut.hasJobs');
    }
    for (const id of ['newVideo', 'newVideoFromProject', 'newVideoFromGitRange', 'createConfig']) {
      expect(when.get(`directorsCut.${id}`), id).toBe('workspaceFolderCount > 0');
    }
    expect(when.get('directorsCut.chooseProjectFolder')).toBe('workspaceFolderCount > 1');
    expect(when.get('directorsCut.openStoryboardVersion')).toBe('false');
  });

  it('does not activate on every window that holds a director-cut.yaml, and declares no virtual workspace support', async () => {
    const p = await pkg();
    expect(p.activationEvents.some((e) => e.startsWith('workspaceContains'))).toBe(false);
    expect(p.activationEvents).toContain('onLanguage:yaml');
    expect(p.capabilities.virtualWorkspaces?.supported).toBe(false);
    expect(p.capabilities.untrustedWorkspaces.supported).toBe('limited');
  });

  it('tool-path settings are machine scoped, so a repository cannot point them at its own executable', async () => {
    const props = (await pkg()).contributes.configuration.properties;
    for (const k of ['directorsCut.ffmpegPath', 'directorsCut.ffprobePath', 'directorsCut.voice.piperPath']) expect(props[k]?.scope, k).toBe('machine');
  });

  it('recommends the Red Hat YAML extension to people who open this repository', async () => {
    const rec = JSON.parse(await fsp.readFile(path.resolve('.vscode/extensions.json'), 'utf8')) as { recommendations: string[] };
    expect(rec.recommendations).toContain('redhat.vscode-yaml');
  });

  it('suggests the YAML extension only when it is missing and was not dismissed', () => {
    expect(shouldSuggestYaml({ installed: false, dismissed: false })).toBe(true);
    expect(shouldSuggestYaml({ installed: true, dismissed: false })).toBe(false);
    expect(shouldSuggestYaml({ installed: false, dismissed: true })).toBe(false);
  });
});
