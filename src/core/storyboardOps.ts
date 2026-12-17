// Pure storyboard helpers: validate, summarize, estimate, edit, and diff by content hash.
import { createHash } from 'node:crypto';
import { nextSceneId } from './ids';
import { MAX_LENGTH, MAX_SCENES, MIN_SCENES, SchemaError, parseScene, type Scene, type SceneKind } from './schemas';

export interface Issue {
  path: string;
  message: string;
}

export interface Summary {
  count: number;
  totalSeconds: number;
  byKind: Record<SceneKind, number>;
}

export interface Estimate {
  /** Fewest model requests for the first build: every run sends at least a call and a result. */
  modelCalls: number;
  /** Most model requests: every run may use the step limit, and each scene may add the type-fix runs (R16.9, C-15). */
  maxModelCalls: number;
  recordings: number;
  voiceClips: number;
}

/** shortcut: these mirror agent MAX_STEPS and app MAX_TYPE_FIXES (core cannot import them); a test keeps them equal. */
export const STEP_LIMIT = 25;
export const TYPE_FIX_RUNS = 3;
const MIN_REQUESTS_PER_RUN = 2;

/** Returns every problem with a scene list. Empty means valid. */
export function validateScenes(scenes: readonly unknown[]): Issue[] {
  const issues: Issue[] = [];
  if (scenes.length < MIN_SCENES) issues.push({ path: 'scenes', message: `needs at least ${MIN_SCENES} scenes` });
  if (scenes.length > MAX_SCENES) issues.push({ path: 'scenes', message: `allows at most ${MAX_SCENES} scenes` });
  const seen = new Set<string>();
  scenes.forEach((s, i) => {
    try {
      const scene = parseScene(s, `scenes[${i}]`);
      if (seen.has(scene.id)) issues.push({ path: `scenes[${i}].id`, message: `duplicate scene id ${scene.id}` });
      seen.add(scene.id);
    } catch (e) {
      if (e instanceof SchemaError) issues.push({ path: e.path, message: e.message.slice(e.path.length + 2) });
      else throw e;
    }
  });
  const total = scenes.reduce<number>((a, s) => a + (typeof (s as Scene)?.seconds === 'number' ? (s as Scene).seconds : 0), 0);
  if (total > MAX_LENGTH) issues.push({ path: 'scenes', message: `total length ${total}s is more than ${MAX_LENGTH}s` });
  return issues;
}

export function summarize(scenes: readonly Scene[]): Summary {
  const byKind: Record<SceneKind, number> = { record: 0, faux: 0, card: 0 };
  let total = 0;
  for (const s of scenes) {
    byKind[s.kind]++;
    total += s.seconds;
  }
  return { count: scenes.length, totalSeconds: total, byKind };
}

/** Rough cost of a first build: one narration and one scene-code call per scene, plus the director. */
export function estimate(scenes: readonly Scene[]): Estimate {
  const recordings = scenes.filter((s) => s.kind === 'record').length;
  // Runs: one director run, then per scene a voiceover run, a scene-builder run, and a capture run for 'record'.
  const runs = 1 + scenes.length * 2 + recordings;
  const maxRuns = runs + scenes.length * TYPE_FIX_RUNS;
  return { modelCalls: runs * MIN_REQUESTS_PER_RUN, maxModelCalls: maxRuns * STEP_LIMIT, recordings, voiceClips: scenes.length };
}

// ------------------------------------------------------------------ edits (all return new arrays)

export function updateScene(scenes: readonly Scene[], id: string, patch: Partial<Omit<Scene, 'id'>>): Scene[] {
  if (!scenes.some((s) => s.id === id)) throw new Error(`no scene ${id}`);
  return scenes.map((s) => (s.id === id ? { ...s, ...patch } : s));
}

export function addScene(scenes: readonly Scene[], partial: Partial<Scene> = {}, index?: number): Scene[] {
  if (scenes.length >= MAX_SCENES) throw new Error(`a storyboard has at most ${MAX_SCENES} scenes`);
  const scene: Scene = {
    id: partial.id ?? nextSceneId(scenes.map((s) => s.id)),
    title: partial.title ?? 'New scene',
    kind: partial.kind ?? 'faux',
    seconds: partial.seconds ?? 10,
    narration: partial.narration ?? ''
  };
  if (partial.url) scene.url = partial.url;
  if (partial.steps) scene.steps = partial.steps;
  if (partial.notes) scene.notes = partial.notes;
  if (partial.roadmap !== undefined) scene.roadmap = partial.roadmap;
  const out = [...scenes];
  out.splice(index === undefined ? out.length : Math.max(0, Math.min(index, out.length)), 0, scene);
  return out;
}

export function removeScene(scenes: readonly Scene[], id: string): Scene[] {
  if (scenes.length <= MIN_SCENES) throw new Error(`a storyboard needs at least ${MIN_SCENES} scenes`);
  if (!scenes.some((s) => s.id === id)) throw new Error(`no scene ${id}`);
  return scenes.filter((s) => s.id !== id);
}

export function moveScene(scenes: readonly Scene[], id: string, toIndex: number): Scene[] {
  const from = scenes.findIndex((s) => s.id === id);
  if (from < 0) throw new Error(`no scene ${id}`);
  const out = [...scenes];
  const [item] = out.splice(from, 1);
  if (!item) throw new Error(`no scene ${id}`);
  out.splice(Math.max(0, Math.min(toIndex, out.length)), 0, item);
  return out;
}

// ------------------------------------------------------------------ diff

/** Hash of everything that changes how a scene looks or sounds. Id and order are not part of it. */
export function sceneHash(s: Scene): string {
  const canonical = JSON.stringify({
    title: s.title,
    kind: s.kind,
    seconds: s.seconds,
    narration: s.narration,
    url: s.url ?? null,
    steps: s.steps ?? null,
    notes: s.notes ?? null,
    roadmap: s.roadmap ?? false
  });
  return createHash('sha1').update(canonical).digest('hex');
}

export interface StoryboardDiff {
  added: string[];
  removed: string[];
  /** Same id, different content. These scenes must be rebuilt. */
  changed: string[];
  unchanged: string[];
  /** True when only the order changed. */
  reordered: boolean;
}

export function diffScenes(before: readonly Scene[], after: readonly Scene[]): StoryboardDiff {
  const b = new Map(before.map((s) => [s.id, s]));
  const a = new Map(after.map((s) => [s.id, s]));
  const added = after.filter((s) => !b.has(s.id)).map((s) => s.id);
  const removed = before.filter((s) => !a.has(s.id)).map((s) => s.id);
  const changed: string[] = [];
  const unchanged: string[] = [];
  for (const s of after) {
    const old = b.get(s.id);
    if (!old) continue;
    (sceneHash(old) === sceneHash(s) ? unchanged : changed).push(s.id);
  }
  const keptBefore = before.filter((s) => a.has(s.id)).map((s) => s.id);
  const keptAfter = after.filter((s) => b.has(s.id)).map((s) => s.id);
  const reordered = keptBefore.join('|') !== keptAfter.join('|');
  return { added, removed, changed, unchanged, reordered };
}

export function describeDiff(d: StoryboardDiff): string {
  const parts: string[] = [];
  if (d.added.length) parts.push(`added ${d.added.join(', ')}`);
  if (d.removed.length) parts.push(`removed ${d.removed.join(', ')}`);
  if (d.changed.length) parts.push(`changed ${d.changed.join(', ')}`);
  if (d.reordered) parts.push('reordered');
  return parts.join('; ') || 'no change';
}

/**
 * Merges scenes posted by the storyboard form with the stored scenes of the same id, so fields the form does not
 * carry (url, steps, notes) survive a save. The form's fields win; `roadmap` follows the form (absent means off).
 * New ids pass as they are. Order and membership come from the form.
 */
export function mergeFormScenes(posted: readonly Scene[], stored: readonly Scene[]): Scene[] {
  const byId = new Map(stored.map((s) => [s.id, s]));
  return posted.map((p) => {
    const old = byId.get(p.id);
    if (!old) return { ...p };
    const merged: Scene = { ...old, ...p };
    if (!p.roadmap) delete merged.roadmap;
    return merged;
  });
}
