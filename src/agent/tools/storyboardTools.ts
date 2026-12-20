// save_storyboard, edit_storyboard, queue_edit. Validation errors go back to the model as text with the
// field path (for example `scenes[2].kind: must be one of record, faux, card`).
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { ToolEnv } from './env';
import { writeJsonAtomic } from '../../core/fsAtomic';
import { StoryboardConflictError, type SaveStoryboardResult } from '../../core/jobStore';
import { JOB_STATUSES, SchemaError, parseScene, parseScenes, type Scene } from '../../core/schemas';
import { addScene, moveScene, removeScene, updateScene } from '../../core/storyboardOps';
import { ToolError, type ToolDef } from '../toolRegistry';

/** Marker the UI reads to show the Keep or Undo card. Removed on keep or undo. */
export const AI_CHANGE_FILE = 'ai-change.json';

export interface AiChangeMarker {
  fromVersion: number;
  toVersion: number;
}

const SCENE_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 40 },
    title: { type: 'string', minLength: 1, maxLength: 200 },
    kind: { type: 'string', enum: ['record', 'faux', 'card'] },
    seconds: { type: 'number', minimum: 1, maximum: 600 },
    narration: { type: 'string', maxLength: 5000 },
    notes: { type: 'string' },
    url: { type: 'string' },
    roadmap: { type: 'boolean' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['goto', 'click', 'type', 'scroll', 'wait'] },
          selector: { type: 'string' },
          text: { type: 'string' },
          url: { type: 'string' },
          ms: { type: 'number' },
          y: { type: 'number' }
        },
        required: ['action']
      }
    }
  },
  required: ['id', 'title', 'kind', 'seconds']
};

function asToolError(err: unknown): ToolError {
  if (err instanceof SchemaError) return new ToolError(err.message);
  return new ToolError((err as Error).message);
}

/** A save made while the storyboard moved under the tool (B-17): the model must read it again. */
async function saveChecked(env: ToolEnv, jobId: string, scenes: Scene[], summary: string | undefined, expectedVersion: number): Promise<SaveStoryboardResult> {
  try {
    return await env.store.saveStoryboard(jobId, scenes, 'crew', summary, { expectedVersion });
  } catch (err) {
    if (err instanceof StoryboardConflictError) throw new ToolError(`${err.message} Call get_job and try again.`);
    throw err;
  }
}

/**
 * Writes the Keep or Undo marker. While a marker ends at the version this change started from, its first `fromVersion`
 * stays, so Undo reverts every AI save of the request and not only the last one (B-8).
 */
async function markAiChange(env: ToolEnv, jobId: string, from: number, to: number): Promise<void> {
  const file = path.join(env.store.jobDir(jobId), AI_CHANGE_FILE);
  let fromVersion = from;
  try {
    const previous = JSON.parse(await fsp.readFile(file, 'utf8')) as Partial<AiChangeMarker>;
    if (previous.toVersion === from && typeof previous.fromVersion === 'number' && previous.fromVersion < from) fromVersion = previous.fromVersion;
  } catch {
    // no marker yet, or an unreadable one: start a new one
  }
  const marker: AiChangeMarker = { fromVersion, toVersion: to };
  await writeJsonAtomic(file, marker);
}

/** Scenes the director added one by one with add_scene, before save_storyboard saves them. */
export const DRAFT_FILE = 'storyboard-draft.json';

async function readDraft(env: ToolEnv, jobId: string): Promise<Scene[]> {
  try {
    const raw = JSON.parse(await fsp.readFile(path.join(env.store.jobDir(jobId), DRAFT_FILE), 'utf8')) as unknown;
    return Array.isArray(raw) ? raw.map((s, i) => parseScene(s, `draft[${i}]`)) : [];
  } catch {
    return [];
  }
}

async function clearDraft(env: ToolEnv, jobId: string): Promise<void> {
  await fsp.rm(path.join(env.store.jobDir(jobId), DRAFT_FILE), { force: true });
}

/**
 * Adds one scene to a draft (or replaces the draft scene with the same id). Some models cannot fill the whole scene list
 * in one save_storyboard call and send an empty list again and again; one scene per call is small enough for them.
 */
export function addSceneTool(env: ToolEnv): ToolDef {
  return {
    name: 'add_scene',
    description:
      'Adds one scene to the storyboard draft, or replaces the draft scene with the same id. Use it when the storyboard is long: call it once per scene in order, then call save_storyboard with no scenes to save the draft.',
    inputSchema: { ...SCENE_SCHEMA, additionalProperties: false },
    roles: ['director'],
    statuses: ['understanding', 'storyboard_review'],
    async handler(input, ctx) {
      let scene: Scene;
      try {
        scene = parseScene(env.redactor.redactDeep(input), 'scene');
      } catch (err) {
        throw asToolError(err);
      }
      const draft = await readDraft(env, ctx.jobId);
      const at = draft.findIndex((s) => s.id === scene.id);
      if (at >= 0) draft[at] = scene;
      else if (draft.length >= 12) throw new ToolError('The draft has 12 scenes, the most a storyboard allows. Call save_storyboard now.');
      else draft.push(scene);
      await writeJsonAtomic(path.join(env.store.jobDir(ctx.jobId), DRAFT_FILE), draft);
      const next = draft.length < 3 ? `Add ${3 - draft.length} more at least, then call save_storyboard with no scenes.` : 'Add more, or call save_storyboard with no scenes to save the draft.';
      return `Draft has ${draft.length} scene${draft.length === 1 ? '' : 's'}: ${draft.map((s) => s.id).join(', ')}. ${next}`;
    }
  };
}

export function saveStoryboardTool(env: ToolEnv): ToolDef {
  return {
    name: 'save_storyboard',
    description:
      'Saves the storyboard (3 to 12 scenes) as a new version. Pass every scene in `scenes`, or leave `scenes` out to save the scenes added with add_scene. While the job is understanding, it moves to storyboard_review and the user decides. Returns the version and the scene ids, or the validation errors with field paths.',
    inputSchema: {
      type: 'object',
      properties: { scenes: { type: 'array', items: SCENE_SCHEMA, maxItems: 12 }, summary: { type: 'string', maxLength: 300 } },
      additionalProperties: false
    },
    roles: ['director'],
    statuses: ['understanding', 'storyboard_review'],
    async handler(input, ctx) {
      const sent = Array.isArray(input.scenes) ? input.scenes : [];
      const draft = sent.length === 0 ? await readDraft(env, ctx.jobId) : [];
      // Seen with Kimi K3.1 on Bedrock: an empty list, 19 times in a row. Say what to do instead of only "at least 3".
      if (sent.length === 0 && draft.length < 3) {
        throw new ToolError(
          `scenes: needs at least 3 items (got 0${draft.length ? `, and the add_scene draft has ${draft.length}` : ''}). ` +
            'Either put every scene (3 to 12) in `scenes` in this one call, or call add_scene once per scene and then save_storyboard with no scenes.'
        );
      }
      if (sent.length > 0 && sent.length < 3) {
        throw new ToolError(
          `scenes: needs at least 3 items (got ${sent.length}). save_storyboard replaces the whole storyboard; it does not add to an earlier call. ` +
            'Send every scene in one call, or use add_scene once per scene and then save_storyboard with no scenes.'
        );
      }
      let scenes: Scene[];
      try {
        scenes = sent.length ? parseScenes(env.redactor.redactDeep(sent)) : parseScenes(draft);
      } catch (err) {
        throw asToolError(err);
      }
      const before = await env.store.get(ctx.jobId);
      const summary = typeof input.summary === 'string' ? input.summary : undefined;
      const saved = await saveChecked(env, ctx.jobId, scenes, summary, before.storyboardVersion);
      const version = saved.storyboard.version;
      if (before.status === 'understanding') {
        await env.store.transition(ctx.jobId, 'storyboard_review', 'agent');
      } else if (before.storyboardVersion > 0) {
        await markAiChange(env, ctx.jobId, before.storyboardVersion, version);
        env.emit({ jobId: ctx.jobId, kind: 'aiChange', message: saved.storyboard.summary });
      }
      await clearDraft(env, ctx.jobId);
      env.emit({ jobId: ctx.jobId, kind: 'storyboard', message: `Storyboard version ${version} saved` });
      return `Saved storyboard version ${version} with scenes: ${scenes.map((s) => s.id).join(', ')}. The user decides next. Stop.`;
    }
  };
}

const OP_SCHEMA = {
  type: 'object',
  properties: {
    op: { type: 'string', enum: ['update', 'add', 'remove', 'move'] },
    sceneId: { type: 'string' },
    fields: { type: 'object' },
    scene: { type: 'object' },
    after: { type: 'string' }
  },
  required: ['op']
};

function indexAfter(scenes: readonly Scene[], after: unknown, opPath: string): number {
  if (after === undefined || after === '') return 0;
  const i = scenes.findIndex((s) => s.id === after);
  if (i < 0) throw new ToolError(`${opPath}.after: no scene ${String(after)}`);
  return i + 1;
}

export function applyOps(scenesIn: readonly Scene[], ops: ReadonlyArray<Record<string, unknown>>): Scene[] {
  let scenes = [...scenesIn];
  ops.forEach((op, i) => {
    const p = `ops[${i}]`;
    const id = typeof op.sceneId === 'string' ? op.sceneId : '';
    try {
      switch (op.op) {
        case 'update': {
          if (!id) throw new ToolError(`${p}.sceneId: is required for update`);
          const fields = (typeof op.fields === 'object' && op.fields !== null ? op.fields : {}) as Record<string, unknown>;
          const { id: _ignored, ...patch } = fields;
          scenes = updateScene(scenes, id, patch as Partial<Omit<Scene, 'id'>>);
          break;
        }
        case 'add': {
          if (typeof op.scene !== 'object' || op.scene === null) throw new ToolError(`${p}.scene: is required for add`);
          scenes = addScene(scenes, op.scene as Partial<Scene>, indexAfter(scenes, op.after, p));
          break;
        }
        case 'remove':
          if (!id) throw new ToolError(`${p}.sceneId: is required for remove`);
          scenes = removeScene(scenes, id);
          break;
        case 'move': {
          if (!id) throw new ToolError(`${p}.sceneId: is required for move`);
          const rest = scenes.filter((s) => s.id !== id);
          if (rest.length === scenes.length) throw new ToolError(`${p}.sceneId: no scene ${id}`);
          scenes = moveScene(scenes, id, indexAfter(rest, op.after, p));
          break;
        }
        default:
          throw new ToolError(`${p}.op: unknown operation`);
      }
    } catch (err) {
      if (err instanceof ToolError) throw err;
      throw new ToolError(`${p}: ${(err as Error).message}`);
    }
  });
  return scenes;
}

export function editStoryboardTool(env: ToolEnv): ToolDef {
  return {
    name: 'edit_storyboard',
    description:
      'Edits the current storyboard with operations (update, add, remove, move) and saves a new version. Pass storyboardVersion from get_job. Change only what was asked. The user can keep or undo the result.',
    inputSchema: {
      type: 'object',
      properties: {
        storyboardVersion: { type: 'integer', minimum: 1 },
        ops: { type: 'array', items: OP_SCHEMA, minItems: 1, maxItems: 30 },
        summary: { type: 'string', maxLength: 300 }
      },
      required: ['storyboardVersion', 'ops'],
      additionalProperties: false
    },
    roles: ['director'],
    statuses: ['storyboard_review', 'building', 'paused', 'scenes_review'],
    async handler(input, ctx) {
      const state = await env.store.get(ctx.jobId);
      if (input.storyboardVersion !== state.storyboardVersion) {
        throw new ToolError(`storyboardVersion: the storyboard is at version ${state.storyboardVersion}, not ${String(input.storyboardVersion)}. Call get_job and try again.`);
      }
      const current = await env.store.getStoryboard(ctx.jobId);
      if (!current) throw new ToolError('There is no storyboard to edit yet. Use save_storyboard.');
      const edited = applyOps(current.scenes, input.ops as Array<Record<string, unknown>>);
      let scenes: Scene[];
      try {
        scenes = parseScenes(env.redactor.redactDeep(edited));
      } catch (err) {
        throw asToolError(err);
      }
      const summary = typeof input.summary === 'string' ? input.summary : undefined;
      const saved = await saveChecked(env, ctx.jobId, scenes, summary, current.version);
      await markAiChange(env, ctx.jobId, current.version, saved.storyboard.version);
      env.emit({ jobId: ctx.jobId, kind: 'aiChange', message: saved.storyboard.summary });
      env.emit({ jobId: ctx.jobId, kind: 'storyboard', message: `Storyboard version ${saved.storyboard.version} saved` });
      const d = saved.diff;
      return `Saved version ${saved.storyboard.version}. Changed: ${d.changed.join(', ') || 'none'}. Added: ${d.added.join(', ') || 'none'}. Removed: ${d.removed.join(', ') || 'none'}. Only the changed and added scenes are rebuilt.`;
    }
  };
}

export function queueEditTool(env: ToolEnv): ToolDef {
  return {
    name: 'queue_edit',
    description:
      'Queues a change the user asked for: ai (storyboard change, text), feedback (how one scene looks, sceneId and text), narration (new narration, sceneId and text) or rebuild (sceneId). Queued changes run between scenes.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['ai', 'feedback', 'rebuild', 'narration'] },
        sceneId: { type: 'string', maxLength: 40 },
        text: { type: 'string', maxLength: 4000 }
      },
      required: ['type'],
      additionalProperties: false
    },
    roles: ['chat'],
    // Not while the final cut renders or after it is done: the request would sit unread (B-12).
    statuses: JOB_STATUSES.filter((s) => s !== 'rendering' && s !== 'done'),
    async handler(input, ctx) {
      const type = input.type as 'ai' | 'feedback' | 'rebuild' | 'narration';
      const text = typeof input.text === 'string' ? input.text.trim() : '';
      const sceneId = typeof input.sceneId === 'string' ? input.sceneId : undefined;
      if (type !== 'rebuild' && !text) throw new ToolError(`text: is required for ${type}`);
      if (type !== 'ai' && !sceneId) throw new ToolError(`sceneId: is required for ${type}`);
      const state = await env.store.get(ctx.jobId);
      if (state.storyboardVersion === 0) throw new ToolError('There is no storyboard yet, so nothing can be queued.');
      if (sceneId) {
        const sb = await env.store.getStoryboard(ctx.jobId);
        if (!sb?.scenes.some((s) => s.id === sceneId)) throw new ToolError(`sceneId: no scene ${sceneId}`);
      }
      const req = await env.store.enqueue(ctx.jobId, { type, text: env.redactor.redact(text), ...(sceneId ? { sceneId } : {}) });
      env.emit({ jobId: ctx.jobId, kind: 'queued', message: `Queued ${type}${sceneId ? ` for ${sceneId}` : ''}` });
      return `Queued ${type} as ${req.id}. It runs between scenes. Tell the user it is queued.`;
    }
  };
}
