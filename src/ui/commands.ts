// Command registration (design 10.1). Each handler resolves its job from an argument, the tree selection, or a Quick Pick.
import path from 'node:path';
import * as vscode from 'vscode';
import type { ModelClient } from '../agent/modelClient';
import type { JobServiceApi, JobSummary } from '../app/jobServiceApi';
import type { LoadedConfig } from '../core/config';
import type { Logger, Ports } from '../core/ports';
import type { Redactor } from '../core/redact';
import type { Brief, Look } from '../core/schemas';
import { LOOKS } from '../core/schemas';
import type { StepName } from '../shared/protocol';
import type { Actions } from './actions';
import { suggestYamlExtension } from './yamlHint';
import type { ConfigHost } from './configHost';
import { briefTextFromRange, defaultBranchRange, readGitRange } from './gitRange';
import type { JobPanels } from './jobPanels';
import type { JobsTree } from './jobsTree';
import { canCancel, canPause, canResume, STATUS_TEXT, versionFile } from './jobsTreeModel';
import type { ModelState } from './modelState';
import type { SetupView } from './setupView';
import { applySubjectAnswers, askSubjectQuestions, lacksSubject, resolveRunSettings } from './briefChecks';
import { askRunChoice } from './runChoice';
import { BlockedError } from './serviceGuard';
import { requireTrust, TRUST_FEATURES } from './trust';
import { API_KEY_CHOICES, saveApiKey } from './apiKeys';

export interface CommandDeps {
  context: vscode.ExtensionContext;
  api: JobServiceApi;
  actions: Actions;
  panels: JobPanels;
  tree: JobsTree;
  log: Logger;
  channel: vscode.LogOutputChannel;
  redactor: Redactor;
  modelState: ModelState;
  setupView: SetupView;
  config: () => ConfigHost | undefined;
  loaded: () => LoadedConfig;
  workspaceRoot: () => string | undefined;
  ports: () => Ports | undefined;
  models: () => ModelClient | undefined;
  /** Why start-up failed, or undefined when the stack is running. */
  unavailable: () => string | undefined;
  /** Re-runs workspace folder choice and start-up. */
  restart: () => Promise<void>;
}

const STEPS: readonly string[] = ['brief', 'storyboard', 'scenes', 'final'];
const asStep = (v: unknown): StepName | undefined => (typeof v === 'string' && STEPS.includes(v) ? (v as StepName) : undefined);

/** Menus pass a tree node, the status bar and buttons pass a string. */
function argJobId(arg: unknown): string | undefined {
  if (typeof arg === 'string') return arg;
  if (typeof arg === 'object' && arg !== null && typeof (arg as { jobId?: unknown }).jobId === 'string') return (arg as { jobId: string }).jobId || undefined;
  return undefined;
}

export function registerCommands(d: CommandDeps): vscode.Disposable[] {
  const { api } = d;
  const subs: vscode.Disposable[] = [];

  /** `needsStack` commands explain the start-up problem instead of failing deep inside the service. */
  const reg = (id: string, fn: (...args: unknown[]) => unknown, needsStack = true): void => {
    subs.push(
      vscode.commands.registerCommand(`directorsCut.${id}`, async (...args: unknown[]) => {
        try {
          const reason = needsStack ? d.unavailable() : undefined;
          if (reason) {
            void vscode.window.showErrorMessage(`Director's Cut could not start: ${reason}`);
            return undefined;
          }
          return await fn(...args);
        } catch (err) {
          const text = err instanceof Error ? err.message : String(err);
          d.log.error(`${id} failed: ${text}`);
          if (!(err instanceof BlockedError && err.reported)) void vscode.window.showErrorMessage(text);
          return undefined;
        }
      })
    );
  };

  async function pickJob(filter: (j: JobSummary) => boolean = () => true, title = 'Which job?'): Promise<JobSummary | undefined> {
    const { jobs } = await api.listJobs();
    const pool = jobs.filter(filter);
    if (pool.length === 0) {
      void vscode.window.showInformationMessage('No job fits. Start one with "Director\'s Cut: New Video".');
      return undefined;
    }
    if (pool.length === 1 && jobs.length === 1) return pool[0];
    const pick = await vscode.window.showQuickPick(
      pool.map((j) => ({ label: j.title, description: STATUS_TEXT[j.status], job: j })),
      { title }
    );
    return pick?.job;
  }

  async function jobFor(arg: unknown, filter?: (j: JobSummary) => boolean, title?: string): Promise<JobSummary | undefined> {
    const id = argJobId(arg) ?? d.tree.selectedJobId;
    if (id) {
      const hit = (await api.listJobs()).jobs.find((j) => j.id === id);
      if (hit) return hit;
    }
    return pickJob(filter, title);
  }

  async function sceneFor(job: JobSummary, arg: unknown, statuses: string[]): Promise<string | undefined> {
    const fromNode = typeof arg === 'object' && arg !== null ? (arg as { sceneId?: unknown }).sceneId : undefined;
    if (typeof fromNode === 'string') return fromNode;
    const pool = job.scenes.filter((s) => statuses.includes(s.status));
    if (pool.length === 0) {
      void vscode.window.showInformationMessage('No scene is in the right state for that.');
      return undefined;
    }
    if (pool.length === 1) return pool[0]?.id;
    return (await vscode.window.showQuickPick(pool.map((s) => ({ label: s.title, description: s.status, id: s.id })), { title: 'Which scene?' }))?.id;
  }

  // ------------------------------------------------------------ new video

  function briefFrom(text: string, source: Brief['source'], over: Partial<Brief> = {}): Brief {
    const c = d.loaded().config;
    const run = Object.fromEntries(Object.entries(c.run).filter(([, v]) => v !== '' && v !== 0));
    return {
      text,
      source,
      look: c.defaults.look as Look,
      lengthSeconds: c.defaults.lengthSeconds,
      audience: c.defaults.audience,
      tone: c.defaults.tone,
      brand: { ...c.brand },
      ...(Object.keys(run).length ? { run: run as unknown as Brief['run'] } : {}),
      ...(c.auth.enabled && c.auth.site ? { authSite: c.auth.site } : {}),
      voice: { provider: c.voice.provider as 'piper' | 'openai' | 'elevenlabs' | 'none' },
      ...over
    };
  }

  /** The full path (R3): a draft job with a title, opened on the Brief step. The crew starts when the user presses Start. */
  async function fullFormFlow(source: Brief['source'], prefill: string, over: Partial<Brief>): Promise<void> {
    let brief = briefFrom(over.text ?? prefill, source, over);
    // R3.4: no subject and no source: up to three short questions before the form opens.
    if (lacksSubject(brief)) {
      const answers = await askSubjectQuestions((q) =>
        Promise.resolve(vscode.window.showInputBox({ title: q.title, prompt: q.prompt, ignoreFocusOut: true, validateInput: q.required ? (v) => (v.trim().length < 3 ? 'Write at least a few words.' : undefined) : undefined }))
      );
      if (!answers) return;
      brief = applySubjectAnswers(brief, answers);
    }
    const title = await vscode.window.showInputBox({
      title: 'New video: title',
      prompt: 'A short name for the video. You fill in the brief next.',
      value: ((brief.text || prefill).split('\n')[0] ?? '').slice(0, 80),
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim().length === 0 ? 'Give the video a title.' : undefined)
    });
    if (title === undefined) return;
    const id = await api.createDraft({ title: title.trim().slice(0, 80), brief });
    await d.panels.open(id, 'brief');
  }

  /** Asks Quick (three prompts) or Full form, then runs it. */
  async function newVideoFlow(source: Brief['source'], prefill = '', over: Partial<Brief> = {}): Promise<void> {
    if (!requireTrust(TRUST_FEATURES.build)) return;
    const how = await vscode.window.showQuickPick(
      [
        { label: 'Quick', description: 'Three questions, the crew starts at once', value: 'quick' as const },
        { label: 'Full form', description: 'Every brief field in the panel; press Start when ready', value: 'full' as const }
      ],
      { title: 'New video', placeHolder: 'How do you want to describe the video?' }
    );
    if (!how) return;
    if (how.value === 'full') return fullFormFlow(source, prefill, over);
    await quickFlow(source, prefill, over);
  }

  /** The fast path: three prompts. */
  async function quickFlow(source: Brief['source'], prefill: string, over: Partial<Brief>): Promise<void> {
    const text = await vscode.window.showInputBox({
      title: 'New video (1 of 3)',
      prompt: 'What should the video show?',
      value: prefill.split('\n')[0] ?? '',
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim().length < 3 ? 'Write at least a few words.' : undefined)
    });
    if (text === undefined) return;
    const defaults = d.loaded().config.defaults;
    const lengths = [30, 60, 90, 120].map((s) => ({ label: `${s} seconds`, description: s === defaults.lengthSeconds ? 'default' : '', value: s }));
    const length = await vscode.window.showQuickPick(lengths, { title: 'New video (2 of 3)', placeHolder: 'How long?' });
    if (!length) return;
    const looks = LOOKS.map((l) => ({ label: l, description: l === defaults.look ? 'default' : '', value: l }));
    const look = await vscode.window.showQuickPick(looks, { title: 'New video (3 of 3)', placeHolder: 'Real product, staged screens, or auto?' });
    if (!look) return;
    const brief = briefFrom(over.text ?? (prefill ? `${text}\n\n${prefill.split('\n').slice(1).join('\n')}`.trim() : text), source, { ...over, lengthSeconds: length.value, look: look.value as Look });
    // R3.5: the real product was asked for, but nothing says how to run it. Ask, or switch to staged on request.
    const resolved = await resolveRunSettings(brief, () => askRunChoice());
    if (!resolved) return;
    const id = await api.createJob({ title: text.slice(0, 80), brief: resolved }, d.modelState.current ? { model: d.modelState.current } : undefined);
    await d.panels.open(id, 'brief');
  }

  reg('newVideo', async (arg) => {
    const prompt = typeof arg === 'object' && arg !== null ? (arg as { prompt?: unknown }).prompt : undefined;
    await newVideoFlow({ type: 'none', value: '' }, typeof prompt === 'string' ? prompt : '');
  });

  reg('newVideoFromProject', async (arg) => {
    const root = d.workspaceRoot();
    if (!root) return void vscode.window.showWarningMessage('Open a folder first.');
    const folder = arg instanceof vscode.Uri ? arg.fsPath : root;
    const rel = path.relative(root, folder) || '.';
    await newVideoFlow({ type: 'folder', value: rel.replace(/\\/g, '/') }, `Show what ${rel === '.' ? 'this project' : rel} does.`);
  });

  reg('newVideoFromGitRange', async (arg) => {
    const root = d.workspaceRoot();
    if (!root) return void vscode.window.showWarningMessage('Open a folder first.');
    if (!requireTrust(TRUST_FEATURES.run)) return;
    const cwd = typeof arg === 'object' && arg !== null && (arg as { rootUri?: vscode.Uri }).rootUri ? (arg as { rootUri: vscode.Uri }).rootUri.fsPath : root;
    const suggestion = typeof arg === 'string' ? arg : await defaultBranchRange(cwd);
    const range = await vscode.window.showInputBox({
      title: 'Git range',
      prompt: 'Which changes to show? For example main..HEAD or HEAD~5..HEAD',
      value: suggestion ?? '',
      ignoreFocusOut: true
    });
    if (!range) return;
    const info = await readGitRange(cwd, range.trim());
    if (info.files.length === 0 && info.commits.length === 0) return void vscode.window.showWarningMessage(`No changes found in ${info.range}.`);
    await newVideoFlow({ type: 'gitRange', value: path.relative(root, cwd).replace(/\\/g, '/') || '.', range: info.range }, `Show what changed in ${info.range}.`, {
      text: briefTextFromRange(info)
    });
  });

  // ------------------------------------------------------------ job commands

  reg('openJob', async (arg, step) => {
    const job = await jobFor(arg);
    if (job) await d.panels.open(job.id, asStep(step));
  });

  reg('resume', async (arg) => {
    const job = await jobFor(arg, canResume, 'Resume which job?');
    if (!job) return;
    if (!requireTrust(TRUST_FEATURES.build)) return;
    await api.resume(job.id);
  });
  reg('pause', async (arg) => {
    const job = await jobFor(arg, canPause, 'Pause which job?');
    if (job) await api.pause(job.id);
  });
  reg('cancel', async (arg) => {
    const job = await jobFor(arg, canCancel, 'Cancel which job?');
    if (!job) return;
    const yes = 'Cancel job';
    const pick = await vscode.window.showWarningMessage(`Cancel "${job.title}"?`, { modal: true, detail: 'The crew stops. Files stay on disk and you can reopen the job later.' }, yes);
    if (pick === yes) await api.cancel(job.id);
  });
  reg('confirmStoryboard', async (arg) => {
    const job = await jobFor(arg, (j) => j.status === 'storyboard_review', 'Confirm which storyboard?');
    if (!job) return;
    if (!requireTrust(TRUST_FEATURES.build)) return;
    const yes = 'Confirm and start building';
    const pick = await vscode.window.showInformationMessage(`Confirm the storyboard of "${job.title}"?`, { modal: true, detail: 'The crew will start recording and building scenes. You can pause at any time.' }, yes);
    if (pick === yes) await api.confirmStoryboard(job.id);
  });
  reg('acceptScene', async (arg, sceneArg) => {
    const job = await jobFor(arg, (j) => j.scenes.some((s) => s.status === 'ready'), 'Accept a scene of which job?');
    if (!job) return;
    const sceneId = await sceneFor(job, typeof arg === 'object' ? arg : sceneArg === undefined ? undefined : { sceneId: sceneArg }, ['ready']);
    if (sceneId) await api.acceptScene(job.id, sceneId);
  });
  reg('rebuildScene', async (arg, sceneArg) => {
    const job = await jobFor(arg, (j) => j.scenes.length > 0, 'Rebuild a scene of which job?');
    if (!job) return;
    const sceneId = await sceneFor(job, typeof arg === 'object' ? arg : sceneArg === undefined ? undefined : { sceneId: sceneArg }, ['ready', 'accepted', 'failed']);
    if (!sceneId) return;
    if (!requireTrust(TRUST_FEATURES.build)) return;
    await api.rebuild(job.id, sceneId);
  });
  reg('makeFinalCut', async (arg) => {
    const job = await jobFor(arg, (j) => j.status === 'scenes_review', 'Make the final cut of which job?');
    if (job) await d.actions.finalCut(job.id);
  });
  reg('revealOutput', async (arg) => {
    const job = await jobFor(arg);
    if (job) await d.actions.revealOutput(job.id);
  });
  reg('signIn', async (arg) => {
    const job = await jobFor(arg);
    if (!job || !requireTrust(TRUST_FEATURES.signIn)) return;
    await api.signIn(job.id);
    d.actions.offerSignedIn(job.id);
  });
  reg('forgetSession', async () => {
    const yes = 'Forget session';
    const pick = await vscode.window.showWarningMessage('Forget the saved sign-in session?', { modal: true, detail: 'The next recording behind a login will ask you to sign in again.' }, yes);
    if (pick === yes) {
      await api.forgetSession();
      void vscode.window.showInformationMessage('Session forgotten.');
    }
  });
  reg('openChat', async () => {
    await vscode.commands.executeCommand('workbench.action.chat.open', { query: '@director ' });
  }, false);
  reg('deleteJob', async (arg) => {
    // An unreadable job (tree node kind 'invalid') is not in listJobs; it can still be deleted by its folder name.
    const invalidId = typeof arg === 'object' && arg !== null && (arg as { kind?: unknown }).kind === 'invalid' ? argJobId(arg) : undefined;
    const job = invalidId ? { id: invalidId, title: invalidId, status: 'failed' as const, interrupted: false } : await jobFor(arg, () => true, 'Delete which job?');
    if (!job) return;
    if (['understanding', 'building', 'rendering'].includes(job.status) && !job.interrupted) {
      return void vscode.window.showWarningMessage('Pause or cancel the job before deleting it.');
    }
    const yes = 'Move to Trash';
    const pick = await vscode.window.showWarningMessage(`Delete "${job.title}"?`, { modal: true, detail: 'The whole job folder, with scenes and videos, goes to the Trash.' }, yes);
    if (pick !== yes) return;
    // The service refuses while the job runs, moves the folder to the Trash and emits 'removed' (tree, panels, Problems).
    // The panel stays open when the Trash call fails (network drive, remote); it closes on 'removed'.
    await api.deleteJob(job.id, { trash: async (dir) => vscode.workspace.fs.delete(vscode.Uri.file(dir), { recursive: true, useTrash: true }) });
    d.panels.close(job.id);
    d.tree.refresh();
  });
  reg('removeRuntime', async () => {
    const setup = d.ports()?.setup;
    if (!setup) return void vscode.window.showErrorMessage("Director's Cut did not start, so there is no runtime to remove.");
    const yes = 'Remove runtime';
    const pick = await vscode.window.showWarningMessage('Remove the installed runtime?', { modal: true, detail: 'Remotion, the recording browser and voices are deleted. Install them again from Check Setup. Your jobs stay.' }, yes);
    if (pick === yes) {
      await setup.removeRuntime();
      void vscode.window.showInformationMessage('Runtime removed.');
    }
  }, false);

  // ------------------------------------------------------------ editors and history

  reg('openStoryboardEditor', async (arg) => {
    const job = await jobFor(arg);
    if (job) await d.actions.openStoryboardEditor(job.id);
  });
  reg('openStoryboardJson', async (arg) => {
    const job = await jobFor(arg);
    if (job) await d.actions.openStoryboardJson(job.id);
  });
  reg('openStoryboardVersion', async (arg, version) => {
    const id = argJobId(arg);
    const v = typeof version === 'number' ? version : (arg as { version?: number } | undefined)?.version;
    if (!id || v === undefined) return;
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(versionFile(api.jobDir(id), v)), { preview: true });
  });
  reg('compareStoryboardVersion', async (arg) => {
    const node = arg as { jobId?: string; version?: number } | undefined;
    if (!node?.jobId || node.version === undefined) return;
    const job = (await api.listJobs()).jobs.find((j) => j.id === node.jobId);
    if (!job) return;
    if (node.version === job.storyboardVersion) return void vscode.window.showInformationMessage('This is the current version.');
    await d.actions.compareStoryboards(job.id, node.version, job.storyboardVersion);
  });
  // Two-version diff from the tree (R8.2): pick one version, then run "Compare with Selected" on another.
  let compareFrom: { jobId: string; version: number } | undefined;
  reg('selectStoryboardVersionForCompare', async (arg) => {
    const node = arg as { jobId?: string; version?: number } | undefined;
    if (!node?.jobId || node.version === undefined) return;
    compareFrom = { jobId: node.jobId, version: node.version };
    await vscode.commands.executeCommand('setContext', 'directorsCut.compareSelected', true);
    void vscode.window.showInformationMessage(`Version ${node.version} selected. Right-click another version and choose "Compare with Selected".`);
  });
  reg('compareStoryboardWithSelected', async (arg) => {
    const node = arg as { jobId?: string; version?: number } | undefined;
    if (!node?.jobId || node.version === undefined) return;
    if (!compareFrom || compareFrom.jobId !== node.jobId) return void vscode.window.showInformationMessage('Select a version of this job first.');
    if (compareFrom.version === node.version) return void vscode.window.showInformationMessage('Pick a different version to compare with.');
    const [a, b] = compareFrom.version < node.version ? [compareFrom.version, node.version] : [node.version, compareFrom.version];
    await d.actions.compareStoryboards(node.jobId, a, b);
  });
  reg('restoreStoryboardVersion', async (arg) => {
    const node = arg as { jobId?: string; version?: number } | undefined;
    if (!node?.jobId || node.version === undefined) return;
    const yes = 'Go back to this version';
    const pick = await vscode.window.showWarningMessage(`Go back to storyboard version ${node.version}?`, { modal: true, detail: 'This makes a new version with that content. Nothing is lost.' }, yes);
    if (pick === yes) await api.restoreStoryboard(node.jobId, node.version);
  });
  reg('revealJobFolder', async (arg) => {
    const job = await jobFor(arg);
    if (job) await d.actions.revealJobFolder(job.id);
  });
  reg('refresh', () => d.tree.refresh(), false);

  // ------------------------------------------------------------ setup, config, model, keys

  reg('checkSetup', () => d.setupView.show(), false);
  reg('createConfig', async () => {
    const host = d.config();
    if (!host) return void vscode.window.showWarningMessage('Open a folder first.');
    await host.createConfig();
    void suggestYamlExtension(d.context.globalState);
  }, false);
  reg('chooseProjectFolder', () => d.restart(), false);
  reg('pickModel', () => d.actions.pickModel(), false);
  reg('showLog', () => d.channel.show(true), false);
  reg('setApiKey', async () => {
    const which = await vscode.window.showQuickPick([...API_KEY_CHOICES], { title: 'Which key?' });
    if (!which) return;
    const value = await vscode.window.showInputBox({ title: `${which.label} API key`, prompt: 'Stored in VS Code Secret Storage. Never written to your project.', password: true, ignoreFocusOut: true });
    if (!value) return;
    if (await saveApiKey(d.context.secrets, d.redactor, which.name, value)) void vscode.window.showInformationMessage(`${which.label} key saved.`);
  }, false);

  return subs;
}
