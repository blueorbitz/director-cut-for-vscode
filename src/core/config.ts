// director-cut.yaml: parse, validate with line and column, fill defaults, and generate the JSON schema.
// One spec object drives the validator and the schema, so they cannot drift apart.
import { LineCounter, isMap, isScalar, isSeq, parseDocument, type Document, type Node } from 'yaml';
import { isInside } from './paths';
import type { RunSpec } from './schemas';
import os from 'node:os';
import path from 'node:path';

export type Spec =
  | { type: 'string'; default?: string; enum?: readonly string[]; description?: string }
  | { type: 'number'; default?: number; min?: number; max?: number; description?: string }
  | { type: 'boolean'; default?: boolean; description?: string }
  | { type: 'array'; items: Spec; default?: unknown[]; description?: string }
  | { type: 'object'; props: Record<string, Spec>; description?: string };

const s = (def: string, description?: string): Spec => ({ type: 'string', default: def, ...(description ? { description } : {}) });

export const CONFIG_SPEC: Spec = {
  type: 'object',
  description: "Director's Cut project configuration.",
  props: {
    folder: s('.director-cut', 'Where jobs, sign-in sessions and the runtime live. Relative to this file.'),
    defaults: {
      type: 'object',
      props: {
        lengthSeconds: { type: 'number', default: 60, min: 15, max: 600, description: 'Default video length.' },
        look: { type: 'string', default: 'auto', enum: ['auto', 'real', 'staged', 'faux', 'explainer'], description: 'auto: real product first. faux: staged screens.' },
        audience: s(''),
        tone: s('')
      }
    },
    brand: {
      type: 'object',
      props: { name: s(''), color: s('#2563eb'), logo: s('', 'Path to a logo image, relative to this file.') }
    },
    run: {
      type: 'object',
      description: 'How to get the app running for recordings.',
      props: {
        mode: { type: 'string', default: 'url', enum: ['task', 'launch', 'url'], description: 'task: a VS Code task. launch: a launch configuration. url: already running.' },
        task: s('', 'Task label, for mode task.'),
        launch: s('', 'Launch configuration name, for mode launch.'),
        url: s('', 'Base URL of the app.'),
        readyWhen: s('', 'URL that answers when the app is ready. Defaults to url.'),
        timeoutSeconds: { type: 'number', default: 60, min: 1, max: 3600 }
      }
    },
    auth: {
      type: 'object',
      description: 'Recording behind a login.',
      props: {
        enabled: { type: 'boolean', default: false },
        site: s('', 'Sign-in page URL.'),
        storage: s('', 'Where the saved session goes. Default: <folder>/auth/state.json. Keep it out of Git.')
      }
    },
    voice: {
      type: 'object',
      props: {
        provider: { type: 'string', default: 'piper', enum: ['piper', 'openai', 'elevenlabs', 'none'] },
        piper: { type: 'object', props: { model: s('en_US-lessac-medium') } },
        openai: { type: 'object', props: { voice: s('alloy'), model: s('gpt-4o-mini-tts') } },
        elevenlabs: { type: 'object', props: { voiceId: s('') } }
      }
    },
    output: { type: 'object', props: { copyFinalTo: s('', 'Folder to copy final.mp4 and subtitles into, relative to this file.') } },
    runtime: {
      type: 'object',
      props: {
        folder: s('', 'Where the HyperFrames runtime, the browsers and Piper are installed. Default: <folder>/runtime.'),
        downloadFfmpeg: { type: 'boolean', default: false }
      }
    },
    git: {
      type: 'object',
      description: 'What the generated .gitignore ignores inside the data folder. Configs, storyboards and job state are always kept.',
      props: {
        ignore: { type: 'array', items: { type: 'string', enum: ['media', 'auth', 'chat', 'jobs'] }, default: ['media', 'auth', 'chat'] }
      }
    }
  }
};

export interface DirectorCutConfig {
  folder: string;
  defaults: { lengthSeconds: number; look: string; audience: string; tone: string };
  brand: { name: string; color: string; logo: string };
  run: { mode: string; task: string; launch: string; url: string; readyWhen: string; timeoutSeconds: number };
  auth: { enabled: boolean; site: string; storage: string };
  voice: {
    provider: string;
    piper: { model: string };
    openai: { voice: string; model: string };
    elevenlabs: { voiceId: string };
  };
  output: { copyFinalTo: string };
  runtime: { folder: string; downloadFfmpeg: boolean };
  git: { ignore: string[] };
}

export interface ConfigDiagnostic {
  severity: 'error' | 'warning';
  message: string;
  /** 0-based. */
  line: number;
  column: number;
  path: string;
}

export interface LoadedConfig {
  config: DirectorCutConfig;
  diagnostics: ConfigDiagnostic[];
  source: 'file' | 'defaults';
  hasErrors: boolean;
}

// ------------------------------------------------------------------ defaults

function defaultsOf(spec: Spec): unknown {
  switch (spec.type) {
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(spec.props)) out[k] = defaultsOf(v);
      return out;
    }
    case 'array':
      return [...(spec.default ?? [])];
    default:
      return spec.default ?? (spec.type === 'string' ? '' : spec.type === 'number' ? 0 : false);
  }
}

export function defaultConfig(): DirectorCutConfig {
  return defaultsOf(CONFIG_SPEC) as DirectorCutConfig;
}

// ------------------------------------------------------------------ validation

interface Ctx {
  doc: Document.Parsed;
  lc: LineCounter;
  diagnostics: ConfigDiagnostic[];
}

function posOf(ctx: Ctx, keyPath: string[], preferKey = false): { line: number; column: number } {
  let node: unknown = keyPath.length ? ctx.doc.getIn(keyPath, true) : ctx.doc.contents;
  if (preferKey && keyPath.length) {
    const parent = keyPath.length > 1 ? ctx.doc.getIn(keyPath.slice(0, -1), true) : ctx.doc.contents;
    if (isMap(parent)) {
      const pair = parent.items.find((p) => isScalar(p.key) && String(p.key.value) === keyPath[keyPath.length - 1]);
      if (pair?.key) node = pair.key;
    }
  }
  const range = (node as Node | null | undefined)?.range;
  if (!range) return { line: 0, column: 0 };
  const p = ctx.lc.linePos(range[0]);
  return { line: p.line - 1, column: p.col - 1 };
}

function report(ctx: Ctx, severity: 'error' | 'warning', keyPath: string[], message: string, preferKey = false): void {
  const { line, column } = posOf(ctx, keyPath, preferKey);
  ctx.diagnostics.push({ severity, message, line, column, path: keyPath.join('.') });
}

function validate(spec: Spec, value: unknown, keyPath: string[], ctx: Ctx): unknown {
  const here = keyPath.join('.') || 'config';
  if (value === undefined || value === null) return defaultsOf(spec);
  switch (spec.type) {
    case 'string':
      if (typeof value !== 'string') {
        report(ctx, 'error', keyPath, `${here} must be text.`);
        return defaultsOf(spec);
      }
      if (spec.enum && !spec.enum.includes(value)) {
        report(ctx, 'error', keyPath, `${here} must be one of: ${spec.enum.join(', ')}.`);
        return defaultsOf(spec);
      }
      return value;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        report(ctx, 'error', keyPath, `${here} must be a number.`);
        return defaultsOf(spec);
      }
      if ((spec.min !== undefined && value < spec.min) || (spec.max !== undefined && value > spec.max)) {
        report(ctx, 'error', keyPath, `${here} must be between ${spec.min ?? '-inf'} and ${spec.max ?? 'inf'}.`);
        return defaultsOf(spec);
      }
      return value;
    case 'boolean':
      if (typeof value !== 'boolean') {
        report(ctx, 'error', keyPath, `${here} must be true or false.`);
        return defaultsOf(spec);
      }
      return value;
    case 'array': {
      if (!Array.isArray(value)) {
        report(ctx, 'error', keyPath, `${here} must be a list.`);
        return defaultsOf(spec);
      }
      return value.map((v, i) => validate(spec.items, v, [...keyPath, String(i)], ctx));
    }
    case 'object': {
      if (typeof value !== 'object' || Array.isArray(value)) {
        report(ctx, 'error', keyPath, `${here} must be a group of settings.`);
        return defaultsOf(spec);
      }
      const obj = value as Record<string, unknown>;
      for (const k of Object.keys(obj)) {
        if (!(k in spec.props)) {
          const known = Object.keys(spec.props).join(', ');
          report(ctx, 'warning', [...keyPath, k], `Unknown setting "${k}". Known: ${known}.`, true);
        }
      }
      const out: Record<string, unknown> = {};
      for (const [k, sub] of Object.entries(spec.props)) out[k] = validate(sub, obj[k], [...keyPath, k], ctx);
      return out;
    }
  }
}

/**
 * runtime.folder may sit outside the project (a shared runtime), but never on something big and personal:
 * a drive root, the home folder or one of its parents, the project or one of its parents.
 */
export function runtimeFolderProblem(folder: string, workspaceRoot: string): string | undefined {
  if (!folder) return undefined;
  const abs = path.resolve(workspaceRoot, folder);
  const root = path.resolve(workspaceRoot);
  if (path.parse(abs).root === abs) return 'runtime.folder must not be a drive or filesystem root.';
  if (isInside(abs, os.homedir())) return 'runtime.folder must not be your home folder or a folder that contains it.';
  if (isInside(abs, root)) return 'runtime.folder must not be the project folder or a folder that contains it.';
  if (path.basename(abs).toLowerCase() === '.git' || isInside(path.join(root, '.git'), abs)) return 'runtime.folder must not be inside .git.';
  return undefined;
}

function checkRuntimeFolder(folder: string, workspaceRoot: string, ctx: Ctx): void {
  const problem = runtimeFolderProblem(folder, workspaceRoot);
  if (problem) report(ctx, 'error', ['runtime', 'folder'], problem);
}

/** Checks that paths which must stay inside the project do. */
function checkPaths(cfg: DirectorCutConfig, workspaceRoot: string, ctx: Ctx): void {
  const inside = (rel: string, keyPath: string[]) => {
    if (!rel) return;
    if (path.isAbsolute(rel) || !isInside(workspaceRoot, path.resolve(workspaceRoot, rel))) {
      report(ctx, 'error', keyPath, `${keyPath.join('.')} must be a folder inside the project.`);
    }
  };
  inside(cfg.folder, ['folder']);
  inside(cfg.auth.storage, ['auth', 'storage']);
  if (cfg.auth.storage) {
    const abs = path.resolve(workspaceRoot, cfg.auth.storage);
    if (!/\.json$/i.test(abs) || abs === path.resolve(workspaceRoot)) report(ctx, 'error', ['auth', 'storage'], 'auth.storage must be a .json file inside the project.');
  }
  checkRuntimeFolder(cfg.runtime.folder, workspaceRoot, ctx);
  inside(cfg.output.copyFinalTo, ['output', 'copyFinalTo']);
  inside(cfg.brand.logo, ['brand', 'logo']);
  if (cfg.folder === '' || path.resolve(workspaceRoot, cfg.folder) === path.resolve(workspaceRoot)) report(ctx, 'error', ['folder'], 'folder must not be the project root.');
  if (cfg.run.mode === 'task' && !cfg.run.task) report(ctx, 'error', ['run', 'task'], 'run.task is needed when run.mode is task.');
  if (cfg.run.mode === 'launch' && !cfg.run.launch) report(ctx, 'error', ['run', 'launch'], 'run.launch is needed when run.mode is launch.');
  if (cfg.auth.enabled && !cfg.auth.site) report(ctx, 'error', ['auth', 'site'], 'auth.site is needed when auth.enabled is true.');
}

export function parseConfigText(text: string, workspaceRoot: string): LoadedConfig {
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, prettyErrors: false });
  const diagnostics: ConfigDiagnostic[] = [];
  const ctx: Ctx = { doc, lc, diagnostics };
  for (const err of doc.errors) {
    const p = err.linePos?.[0];
    diagnostics.push({ severity: 'error', message: err.message.split('\n')[0] ?? 'YAML error', line: (p?.line ?? 1) - 1, column: (p?.col ?? 1) - 1, path: '' });
  }
  if (diagnostics.length > 0) {
    return { config: defaultConfig(), diagnostics, source: 'file', hasErrors: true };
  }
  const raw = doc.toJS() as unknown;
  if (raw !== null && raw !== undefined && (typeof raw !== 'object' || Array.isArray(raw))) {
    report(ctx, 'error', [], 'The file must contain settings written as "name: value".');
    return { config: defaultConfig(), diagnostics, source: 'file', hasErrors: true };
  }
  const config = validate(CONFIG_SPEC, raw ?? {}, [], ctx) as DirectorCutConfig;
  if (config.defaults.look === 'staged') config.defaults.look = 'faux';
  checkPaths(config, workspaceRoot, ctx);
  void isSeq;
  return { config, diagnostics, source: 'file', hasErrors: diagnostics.some((d) => d.severity === 'error') };
}

export function defaultLoaded(): LoadedConfig {
  return { config: defaultConfig(), diagnostics: [], source: 'defaults', hasErrors: false };
}

// ------------------------------------------------------------------ run spec for a brief

/**
 * The run settings a new brief starts with. A mode counts only when the field it needs is filled in:
 * the defaults say mode "url" with no url, which would make the brief invalid. Nothing to run gives undefined.
 */
export function runSpecFromConfig(run: DirectorCutConfig['run']): RunSpec | undefined {
  const timeout = run.timeoutSeconds > 0 ? { timeoutSeconds: run.timeoutSeconds } : {};
  const ready = run.readyWhen ? { readyWhen: run.readyWhen } : {};
  if (run.mode === 'task' && run.task) return { mode: 'task', task: run.task, ...ready, ...timeout };
  if (run.mode === 'launch' && run.launch) return { mode: 'launch', launch: run.launch, ...ready, ...timeout };
  if (run.mode === 'url' && run.url) return { mode: 'url', url: run.url, ...ready, ...timeout };
  return undefined;
}

// ------------------------------------------------------------------ derived paths

export function dataRootOf(config: DirectorCutConfig, workspaceRoot: string): string {
  return path.resolve(workspaceRoot, config.folder);
}

export function runtimeRootOf(config: DirectorCutConfig, workspaceRoot: string): string {
  return config.runtime.folder ? path.resolve(workspaceRoot, config.runtime.folder) : path.join(dataRootOf(config, workspaceRoot), 'runtime');
}

export function authStatePathOf(config: DirectorCutConfig, workspaceRoot: string): string {
  return config.auth.storage ? path.resolve(workspaceRoot, config.auth.storage) : path.join(dataRootOf(config, workspaceRoot), 'auth', 'state.json');
}

// ------------------------------------------------------------------ JSON schema

function toSchema(spec: Spec): Record<string, unknown> {
  const base: Record<string, unknown> = {};
  if (spec.description) base.description = spec.description;
  switch (spec.type) {
    case 'string':
      return { ...base, type: 'string', ...(spec.enum ? { enum: [...spec.enum] } : {}), ...(spec.default !== undefined ? { default: spec.default } : {}) };
    case 'number':
      return {
        ...base,
        type: 'number',
        ...(spec.min !== undefined ? { minimum: spec.min } : {}),
        ...(spec.max !== undefined ? { maximum: spec.max } : {}),
        ...(spec.default !== undefined ? { default: spec.default } : {})
      };
    case 'boolean':
      return { ...base, type: 'boolean', ...(spec.default !== undefined ? { default: spec.default } : {}) };
    case 'array':
      return { ...base, type: 'array', items: toSchema(spec.items), ...(spec.default ? { default: spec.default } : {}) };
    case 'object':
      return {
        ...base,
        type: 'object',
        properties: Object.fromEntries(Object.entries(spec.props).map(([k, v]) => [k, toSchema(v)])),
        additionalProperties: false
      };
  }
}

export function configJsonSchema(): Record<string, unknown> {
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: "Director's Cut configuration",
    ...toSchema(CONFIG_SPEC)
  };
}

// ------------------------------------------------------------------ starter file

export function starterConfigYaml(): string {
  return `# Director's Cut settings for this project. Share this file through Git.
# Docs: every setting is optional. Remove what you do not need.

folder: .director-cut        # jobs, sign-in sessions and the runtime live here

defaults:
  lengthSeconds: 60          # 15 to 600
  look: auto                 # auto | real | staged | explainer
  audience: ""
  tone: ""

brand:
  name: ""
  color: "#2563eb"
  logo: ""

run:                         # how to get the app running for recordings
  mode: url                  # task | launch | url
  url: http://localhost:3000
  # task: "npm: dev"         # for mode task: a VS Code task label
  # launch: "Run web"        # for mode launch: a launch configuration name
  # readyWhen: http://localhost:3000/health

auth:                        # recording behind a login
  enabled: false
  # site: http://localhost:3000/login
  # storage: .director-cut/auth/state.json   # never commit this file

voice:
  provider: piper            # piper | openai | elevenlabs | none
  piper:
    model: en_US-lessac-medium

output:
  copyFinalTo: ""            # for example docs/demo

runtime:
  folder: ""                 # default: <folder>/runtime
  downloadFfmpeg: false

git:
  ignore: [media, auth, chat]
`;
}
