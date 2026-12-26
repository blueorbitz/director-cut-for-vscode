// capture_scene, synthesize_scene, write_scene. The tools check the input and hand the work to the
// orchestrator through SceneHooks: the orchestrator owns the build folder, the ports and the status.
import type { ToolEnv } from './env';
import { EXAMPLE_NAMES, SCENE_EXAMPLES } from '../prompts/examples';
import { MAX_SCENE_BYTES } from '../sceneScan';
import { ToolError, type ToolContext, type ToolDef } from '../toolRegistry';

function sceneOf(input: Record<string, unknown>, ctx: ToolContext): string {
  const id = typeof input.sceneId === 'string' && input.sceneId ? input.sceneId : ctx.sceneId;
  if (!id) throw new ToolError('sceneId: is required');
  if (ctx.sceneId && id !== ctx.sceneId) throw new ToolError(`sceneId: this run works on scene ${ctx.sceneId}, not ${id}`);
  return id;
}

function hooks(env: ToolEnv): NonNullable<ToolEnv['scene']> {
  if (!env.scene) throw new ToolError('This tool is not available right now.');
  return env.scene;
}

export function captureSceneTool(env: ToolEnv): ToolDef {
  return {
    name: 'capture_scene',
    description: 'Records one `record` scene from the running app with the steps in the storyboard. Returns the result or the reason it failed.',
    inputSchema: { type: 'object', properties: { sceneId: { type: 'string' } }, additionalProperties: false },
    roles: ['capture'],
    statuses: ['building', 'paused'],
    handler: (input, ctx) => hooks(env).capture(ctx.jobId, sceneOf(input, ctx), ctx.signal)
  };
}

export function synthesizeSceneTool(env: ToolEnv): ToolDef {
  return {
    name: 'synthesize_scene',
    description: 'Makes the narration audio and caption cues for one scene from the text. Empty text means a silent scene. Returns audioSeconds, provider and silent.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', maxLength: 5000 }, sceneId: { type: 'string' } },
      required: ['text'],
      additionalProperties: false
    },
    roles: ['voiceover'],
    statuses: ['building', 'paused'],
    handler: (input, ctx) => hooks(env).synthesize(ctx.jobId, sceneOf(input, ctx), env.redactor.redact(String(input.text)), ctx.signal)
  };
}

export function getExampleTool(_env: ToolEnv): ToolDef {
  return {
    name: 'get_example',
    description:
      'Returns the source of one finished example scene to copy and adapt: table (a list that loads, is searched and filtered), form (typing, a plan, a button, a toast), dashboard (numbers, a list, a confirm dialog) or record (a recorded clip with the planned camera). Call it before you write a staged or recorded scene.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', enum: EXAMPLE_NAMES } },
      required: ['name'],
      additionalProperties: false
    },
    roles: ['scene-builder'],
    statuses: ['building', 'paused'],
    handler: async (input) => {
      const name = String(input.name);
      const text = SCENE_EXAMPLES[name];
      if (!text) throw new ToolError(`name: must be one of ${EXAMPLE_NAMES.join(', ')}`);
      return `Example "${name}". Keep its structure, replace the labels, data and positions with the product's own.\n\n${text}`;
    }
  };
}

export function writeSceneTool(env: ToolEnv): ToolDef {
  return {
    name: 'write_scene',
    description:
      'Saves one scene and checks it at once: sceneHtml is the markup inside the scene (dc-*, ss-* and x-* tags and plain HTML), sceneJs an optional plain script (DC.component, DC.props, DC.animate). Returns ok, or the errors (file, line, message) and fixesLeft. Send the whole scene the first time. To fix check findings after that, send ONLY patches (exact find/replace edits to the last saved scene, each find text matching once) or the whole corrected file, with no sceneHtml and no re-planning.',
    inputSchema: {
      type: 'object',
      properties: {
        sceneHtml: { type: 'string', minLength: 1, maxLength: MAX_SCENE_BYTES },
        sceneJs: { type: 'string', maxLength: MAX_SCENE_BYTES },
        // Edits to the last saved scene, instead of sceneHtml. Each find must match exactly once.
        patches: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            properties: { file: { type: 'string', enum: ['scene.html', 'scene.js'] }, find: { type: 'string', minLength: 1, maxLength: MAX_SCENE_BYTES }, replace: { type: 'string', maxLength: MAX_SCENE_BYTES } },
            required: ['file', 'find', 'replace'],
            additionalProperties: false
          }
        },
        data: { type: 'object' },
        sceneId: { type: 'string' },
        // Shown to the user beside the version, so they can see whether their feedback was used.
        changes: { type: 'array', items: { type: 'string', maxLength: 300 }, maxItems: 10 }
      },
      additionalProperties: false
    },
    roles: ['scene-builder'],
    statuses: ['building', 'paused'],
    handler: (input, ctx) => {
      const patches = Array.isArray(input.patches) ? (input.patches as Array<{ file: string; find: string; replace: string }>) : undefined;
      if (patches && typeof input.sceneHtml === 'string') throw new ToolError('Send either sceneHtml or patches, not both.');
      if (!patches && typeof input.sceneHtml !== 'string') throw new ToolError('sceneHtml: is required (or send patches to fix the last saved scene)');
      return hooks(env).writeScene(
        ctx.jobId,
        sceneOf(input, ctx),
        patches ? '' : String(input.sceneHtml),
        typeof input.sceneJs === 'string' ? input.sceneJs : undefined,
        (input.data as Record<string, unknown> | undefined) ?? undefined,
        ctx.signal,
        Array.isArray(input.changes) ? input.changes.filter((c): c is string => typeof c === 'string') : undefined,
        patches
      );
    }
  };
}
