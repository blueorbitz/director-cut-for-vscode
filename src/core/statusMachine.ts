import type { Actor, JobStatus, SceneStatus } from './schemas';

export interface Transition {
  from: JobStatus;
  to: JobStatus;
  actors: readonly Actor[];
  /** Human name when this is an action only the user can take. */
  gate?: string;
}

const UI: readonly Actor[] = ['ui'];
const UI_ORCH: readonly Actor[] = ['ui', 'orchestrator'];
const ORCH: readonly Actor[] = ['orchestrator'];

/** The only job status changes that exist. Anything else is refused. */
export const TRANSITIONS: readonly Transition[] = [
  { from: 'draft', to: 'awaiting_confirmation', actors: ORCH },
  { from: 'draft', to: 'understanding', actors: UI_ORCH },
  { from: 'awaiting_confirmation', to: 'understanding', actors: UI, gate: 'allow third-party URL' },
  { from: 'understanding', to: 'storyboard_review', actors: ['agent', 'orchestrator'] },
  { from: 'storyboard_review', to: 'building', actors: UI, gate: 'confirm storyboard' },
  { from: 'storyboard_review', to: 'understanding', actors: UI_ORCH },
  { from: 'building', to: 'paused', actors: UI, gate: 'pause' },
  { from: 'paused', to: 'building', actors: UI, gate: 'resume' },
  { from: 'building', to: 'scenes_review', actors: ORCH },
  { from: 'scenes_review', to: 'building', actors: UI_ORCH },
  { from: 'scenes_review', to: 'storyboard_review', actors: UI, gate: 'reopen storyboard' },
  { from: 'scenes_review', to: 'rendering', actors: UI, gate: 'make final cut' },
  { from: 'rendering', to: 'done', actors: ORCH },
  { from: 'rendering', to: 'scenes_review', actors: UI_ORCH },
  { from: 'done', to: 'scenes_review', actors: UI, gate: 'reopen finished job' },
  { from: 'draft', to: 'cancelled', actors: UI, gate: 'cancel' },
  { from: 'awaiting_confirmation', to: 'cancelled', actors: UI, gate: 'cancel' },
  { from: 'understanding', to: 'cancelled', actors: UI, gate: 'cancel' },
  { from: 'storyboard_review', to: 'cancelled', actors: UI, gate: 'cancel' },
  { from: 'building', to: 'cancelled', actors: UI, gate: 'cancel' },
  { from: 'paused', to: 'cancelled', actors: UI, gate: 'cancel' },
  { from: 'scenes_review', to: 'cancelled', actors: UI, gate: 'cancel' },
  { from: 'understanding', to: 'failed', actors: ORCH },
  { from: 'building', to: 'failed', actors: ORCH },
  { from: 'rendering', to: 'failed', actors: ORCH },
  { from: 'failed', to: 'understanding', actors: UI, gate: 'retry' },
  { from: 'failed', to: 'building', actors: UI, gate: 'retry' },
  { from: 'failed', to: 'scenes_review', actors: UI, gate: 'retry' },
  { from: 'cancelled', to: 'draft', actors: UI, gate: 'reopen cancelled job' }
];

export function allowedActors(from: JobStatus, to: JobStatus): readonly Actor[] {
  return TRANSITIONS.find((t) => t.from === from && t.to === to)?.actors ?? [];
}

export function can(from: JobStatus, to: JobStatus, actor: Actor): boolean {
  return allowedActors(from, to).includes(actor);
}

export class TransitionError extends Error {
  constructor(
    readonly from: JobStatus,
    readonly to: JobStatus,
    readonly actor: Actor
  ) {
    super(
      allowedActors(from, to).length === 0
        ? `Job cannot go from ${from} to ${to}.`
        : `Only the user can move a job from ${from} to ${to}. Refused for ${actor}.`
    );
    this.name = 'TransitionError';
  }
}

export class GateError extends Error {
  constructor(readonly gate: string, readonly actor: Actor) {
    super(`Only the user can ${gate}. Refused for ${actor}.`);
    this.name = 'GateError';
  }
}

export function assertTransition(from: JobStatus, to: JobStatus, actor: Actor): void {
  if (!can(from, to, actor)) throw new TransitionError(from, to, actor);
}

/** Transitions only the user may perform. */
export const GATES: readonly Transition[] = TRANSITIONS.filter((t) => t.actors.length === 1 && t.actors[0] === 'ui');

// ------------------------------------------------------------------ scenes

export interface SceneTransition {
  from: SceneStatus;
  to: SceneStatus;
  actors: readonly Actor[];
  gate?: string;
}

export const SCENE_TRANSITIONS: readonly SceneTransition[] = [
  { from: 'pending', to: 'building', actors: ORCH },
  { from: 'building', to: 'ready', actors: ORCH },
  { from: 'building', to: 'failed', actors: ORCH },
  { from: 'building', to: 'pending', actors: UI_ORCH },
  { from: 'ready', to: 'accepted', actors: UI, gate: 'accept scene' },
  { from: 'accepted', to: 'ready', actors: UI, gate: 'undo accept' },
  { from: 'ready', to: 'pending', actors: UI_ORCH },
  { from: 'accepted', to: 'pending', actors: UI_ORCH },
  { from: 'failed', to: 'pending', actors: UI_ORCH },
  { from: 'ready', to: 'building', actors: ORCH },
  { from: 'accepted', to: 'building', actors: ORCH },
  { from: 'failed', to: 'building', actors: ORCH }
];

export function canScene(from: SceneStatus, to: SceneStatus, actor: Actor): boolean {
  return SCENE_TRANSITIONS.some((t) => t.from === from && t.to === to && t.actors.includes(actor));
}

export const SCENE_GATES: readonly SceneTransition[] = SCENE_TRANSITIONS.filter(
  (t) => t.actors.length === 1 && t.actors[0] === 'ui'
);
