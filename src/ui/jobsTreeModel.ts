// Pure model of the Jobs tree: nodes, labels, icons, context values. No `vscode` import, so it is unit tested.
// Children are computed lazily from JobSummary data (R21.2): scenes and versions only when a node is expanded.
import path from 'node:path';
import type { JobSummary } from '../app/jobServiceApi';
import type { JobStatus } from '../core/schemas';

export type TreeKind = 'job' | 'step' | 'scene' | 'version' | 'invalid' | 'message';
export type StepKind = 'storyboard' | 'scenes' | 'output' | 'history';

export interface TreeNode {
  /** Stable id used by VS Code to keep expansion state. */
  id: string;
  kind: TreeKind;
  jobId: string;
  label: string;
  description?: string;
  tooltip?: string;
  /** ThemeIcon id, for example `pass` or `sync~spin`. */
  icon: string;
  collapsible: 'none' | 'collapsed';
  /** Space-separated flags. package.json `when` clauses match on them. */
  contextValue: string;
  step?: StepKind;
  sceneId?: string;
  version?: number;
  /** Command to run when the node is clicked. */
  command?: { id: string; args: unknown[] };
}

export const STATUS_TEXT: Record<JobStatus, string> = {
  draft: 'Draft',
  awaiting_confirmation: 'Needs your OK',
  understanding: 'Reading the project',
  storyboard_review: 'Storyboard ready',
  building: 'Building scenes',
  paused: 'Paused',
  scenes_review: 'Review scenes',
  rendering: 'Rendering',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled'
};

const STATUS_ICON: Record<JobStatus, string> = {
  draft: 'circle-outline',
  awaiting_confirmation: 'question',
  understanding: 'sync~spin',
  storyboard_review: 'edit',
  building: 'sync~spin',
  paused: 'debug-pause',
  scenes_review: 'eye',
  rendering: 'sync~spin',
  done: 'pass',
  failed: 'error',
  cancelled: 'circle-slash'
};

const SCENE_ICON: Record<string, string> = {
  pending: 'circle-outline',
  building: 'sync~spin',
  ready: 'eye',
  accepted: 'pass',
  failed: 'error'
};

const LIVE: readonly JobStatus[] = ['understanding', 'building', 'rendering'];

export function canPause(j: Pick<JobSummary, 'status' | 'interrupted'>): boolean {
  return j.status === 'building' && !j.interrupted;
}
export function canResume(j: Pick<JobSummary, 'status' | 'interrupted'>): boolean {
  return j.status === 'paused' || j.interrupted;
}
export function canCancel(j: Pick<JobSummary, 'status'>): boolean {
  return !['done', 'failed', 'cancelled'].includes(j.status);
}

export function jobContext(j: JobSummary): string {
  const flags = ['job'];
  if (canPause(j)) flags.push('canPause');
  if (canResume(j)) flags.push('canResume');
  if (canCancel(j)) flags.push('canCancel');
  if (j.interrupted) flags.push('interrupted');
  if (j.hasOutput) flags.push('hasOutput');
  if (LIVE.includes(j.status) && !j.interrupted) flags.push('live');
  return flags.join(' ');
}

export function jobNode(j: JobSummary): TreeNode {
  const description = j.interrupted ? 'Interrupted. Resume to continue.' : STATUS_TEXT[j.status];
  return {
    id: `job:${j.id}`,
    kind: 'job',
    jobId: j.id,
    label: j.title || j.id,
    description,
    tooltip: `${j.title}\n${description}\nUpdated ${j.updatedAt}`,
    icon: j.interrupted ? 'warning' : STATUS_ICON[j.status],
    collapsible: 'collapsed',
    contextValue: jobContext(j),
    command: { id: 'directorsCut.openJob', args: [j.id] }
  };
}

export function invalidNode(id: string, error: string): TreeNode {
  return {
    id: `invalid:${id}`,
    kind: 'invalid',
    jobId: id,
    label: id,
    description: 'Cannot be read',
    tooltip: error,
    icon: 'warning',
    collapsible: 'none',
    contextValue: 'invalid'
  };
}

export function messageNode(id: string, label: string, icon = 'info'): TreeNode {
  return { id: `message:${id}`, kind: 'message', jobId: '', label, icon, collapsible: 'none', contextValue: 'message' };
}

function stepNodes(j: JobSummary): TreeNode[] {
  const open = (step: string) => ({ id: 'directorsCut.openJob', args: [j.id, step] });
  const doneScenes = j.scenes.filter((s) => s.status === 'accepted').length;
  return [
    {
      id: `step:${j.id}:storyboard`,
      kind: 'step',
      jobId: j.id,
      step: 'storyboard',
      label: 'Storyboard',
      description: j.storyboardVersion > 0 ? `v${j.storyboardVersion}` : 'none yet',
      icon: 'list-ordered',
      collapsible: 'none',
      contextValue: 'step storyboard',
      command: { id: 'directorsCut.openStoryboardEditor', args: [j.id] }
    },
    {
      id: `step:${j.id}:scenes`,
      kind: 'step',
      jobId: j.id,
      step: 'scenes',
      label: 'Scenes',
      description: j.scenes.length ? `${doneScenes} of ${j.scenes.length} accepted` : 'none yet',
      icon: 'device-camera-video',
      collapsible: j.scenes.length ? 'collapsed' : 'none',
      contextValue: 'step scenes',
      command: open('scenes')
    },
    {
      id: `step:${j.id}:output`,
      kind: 'step',
      jobId: j.id,
      step: 'output',
      label: 'Output',
      description: j.hasOutput ? 'final.mp4 ready' : 'not rendered',
      icon: j.hasOutput ? 'file-media' : 'circle-outline',
      collapsible: 'none',
      contextValue: j.hasOutput ? 'step output hasOutput' : 'step output',
      command: j.hasOutput ? { id: 'directorsCut.revealOutput', args: [j.id] } : open('final')
    },
    {
      id: `step:${j.id}:history`,
      kind: 'step',
      jobId: j.id,
      step: 'history',
      label: 'History',
      description: `${j.storyboardVersion} storyboard version${j.storyboardVersion === 1 ? '' : 's'}`,
      icon: 'history',
      collapsible: j.storyboardVersion > 0 ? 'collapsed' : 'none',
      contextValue: 'step history'
    }
  ];
}

function sceneNodes(j: JobSummary): TreeNode[] {
  return j.scenes.map((s) => ({
    id: `scene:${j.id}:${s.id}`,
    kind: 'scene',
    jobId: j.id,
    sceneId: s.id,
    label: s.title || s.id,
    description: s.version > 0 ? `${s.status}, v${s.version}` : s.status,
    icon: SCENE_ICON[s.status] ?? 'circle-outline',
    collapsible: 'none',
    contextValue: `scene ${s.status}`,
    command: { id: 'directorsCut.openJob', args: [j.id, 'scenes'] }
  }));
}

function versionNodes(j: JobSummary): TreeNode[] {
  const out: TreeNode[] = [];
  for (let v = j.storyboardVersion; v >= 1; v--) {
    out.push({
      id: `version:${j.id}:${v}`,
      kind: 'version',
      jobId: j.id,
      version: v,
      label: `Version ${v}`,
      description: v === j.storyboardVersion ? 'current' : undefined,
      icon: v === j.storyboardVersion ? 'circle-filled' : 'history',
      collapsible: 'none',
      contextValue: v === j.storyboardVersion ? 'version current' : 'version',
      command: { id: 'directorsCut.openStoryboardVersion', args: [j.id, v] }
    });
  }
  return out;
}

/** Children of `element`, or the roots when undefined. `jobs` is the latest list from the service. */
export function childrenOf(
  data: { jobs: JobSummary[]; invalid: Array<{ id: string; error: string }> },
  element?: TreeNode
): TreeNode[] {
  if (!element) {
    const sorted = [...data.jobs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return [...sorted.map(jobNode), ...data.invalid.map((i) => invalidNode(i.id, i.error))];
  }
  const job = data.jobs.find((j) => j.id === element.jobId);
  if (!job) return [];
  if (element.kind === 'job') return stepNodes(job);
  if (element.kind === 'step' && element.step === 'scenes') return sceneNodes(job);
  if (element.kind === 'step' && element.step === 'history') return versionNodes(job);
  return [];
}

/** Path of one stored storyboard version, for opening and diffing. */
export function versionFile(jobDir: string, version: number): string {
  return path.join(jobDir, 'storyboard.versions', `${version}.json`);
}
