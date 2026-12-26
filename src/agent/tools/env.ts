// What the tools need from the host. The app layer builds one of these.
import * as fs from 'node:fs';
import path from 'node:path';
import type { JobStore } from '../../core/jobStore';
import { isInside, resolveInside } from '../../core/paths';
import type { Redactor } from '../../core/redact';
import type { Scene } from '../../core/schemas';
import { ToolError } from '../toolRegistry';

export interface FetchResult {
  status: number;
  /** URL after redirects. */
  finalUrl: string;
  contentType: string;
  body: string;
}

export interface FetchOptions {
  signal: AbortSignal;
  /** Called before every hop of a redirect chain. Return false to stop at that hop. */
  allow(url: string): boolean;
}

/** Injected so tests never touch the network. */
export type Fetcher = (url: string, opts: FetchOptions) => Promise<FetchResult>;

export type AgentEventKind = 'needUrlConfirm' | 'queued' | 'storyboard' | 'aiChange';

export interface AgentEvent {
  jobId: string;
  kind: AgentEventKind;
  message?: string;
  url?: string;
}

/** Work the orchestrator does when a scene tool is called. The tool only validates and passes on. */
export interface SceneHooks {
  /** Records the scene. Returns text for the model, or throws ToolError. */
  capture(jobId: string, sceneId: string, signal: AbortSignal): Promise<string>;
  synthesize(jobId: string, sceneId: string, text: string, signal: AbortSignal): Promise<string>;
  /** Writes scene.html (and scene.js) into the open build, checks them and returns the report for the model. */
  /** `changes`: the builder's own lines on what it changed for the feedback, one per point. patches: edits to the last saved scene instead of a whole scene (sceneHtml is then empty). */
  writeScene(jobId: string, sceneId: string, sceneHtml: string, sceneJs: string | undefined, data: Record<string, unknown> | undefined, signal: AbortSignal, changes?: string[], patches?: Array<{ file: string; find: string; replace: string }>): Promise<string>;
}

export interface ToolEnv {
  store: JobStore;
  workspaceRoot: string;
  redactor: Redactor;
  emit(e: AgentEvent): void;
  fetcher: Fetcher;
  /** Absolute folders the file tools must never read (auth state, runtime). */
  denyDirs: string[];
  /** Hosts the user's own config says are the app under test (config.run.url). Trusted. Never filled from a model. */
  ownHosts?: string[];
  /** Set by the orchestrator. Without it the scene tools are not registered. */
  scene?: SceneHooks;
}

const WIN_DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\..*)?$/i;
const SHORT_NAME = /~\d/;

/** Why a single path segment is unsafe, or undefined. Drive letters are stripped before this runs. */
function badSegment(seg: string): string | undefined {
  if (seg === '' || seg === '.' || seg === '..') return undefined;
  if (seg.includes(':')) return 'alternate data streams and drive-relative names are not allowed';
  if (/[. ]$/.test(seg)) return 'names ending in a dot or a space are not allowed';
  if (WIN_DEVICE.test(seg)) return 'device names are not allowed';
  if (SHORT_NAME.test(seg) && process.platform === 'win32') return '8.3 short names are not allowed';
  if (/[<>"|?*]/.test(seg)) return 'characters not allowed in a file name';
  return undefined;
}

function lower(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

function realOrSelf(p: string): string {
  // Real path of the deepest part that exists, plus the rest.
  let cur = path.resolve(p);
  const tail: string[] = [];
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  try {
    cur = fs.realpathSync.native(cur);
  } catch {
    // keep lexical
  }
  return path.join(cur, ...tail);
}

/**
 * Maps a tool path (relative, or absolute inside the workspace) to an absolute path inside the workspace.
 * The path must be what it looks like: no link, junction, short name, stream or device name on the way,
 * and neither the written path nor the real path may be under a deny folder.
 */
export function resolveWorkspacePath(env: Pick<ToolEnv, 'workspaceRoot' | 'denyDirs'>, p: string): string {
  const raw = p.trim() === '' ? '.' : p.trim();
  if (raw.includes('\0')) throw new ToolError(`${raw}: path contains a NUL byte`);
  if (/^\\\\[?.]\\/.test(raw) || raw.startsWith('//?/') || raw.startsWith('//./')) throw new ToolError(`${raw}: device paths are not allowed`);
  let rel: string;
  if (path.isAbsolute(raw)) {
    if (!isInside(env.workspaceRoot, raw)) throw new ToolError(`${raw}: is outside the workspace`);
    rel = path.relative(env.workspaceRoot, raw) || '.';
  } else {
    rel = raw;
  }
  for (const seg of rel.split(/[\\/]+/)) {
    const why = badSegment(seg);
    if (why) throw new ToolError(`${raw}: ${why}`);
  }
  let abs: string;
  try {
    abs = resolveInside(env.workspaceRoot, rel);
  } catch (err) {
    throw new ToolError(`${raw}: ${(err as Error).message}`);
  }
  // Every existing part of the path from the workspace down must be a plain file or folder.
  let cur = env.workspaceRoot;
  for (const seg of path.relative(env.workspaceRoot, abs).split(path.sep).filter(Boolean)) {
    cur = path.join(cur, seg);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(cur);
    } catch {
      break;
    }
    if (st.isSymbolicLink()) throw new ToolError(`${raw}: links are not followed`);
  }
  // Belt and braces: the real path must be the same path, case aside.
  const realRoot = realOrSelf(env.workspaceRoot);
  const real = realOrSelf(abs);
  if (lower(path.relative(realRoot, real)) !== lower(path.relative(env.workspaceRoot, abs))) {
    throw new ToolError(`${raw}: resolves somewhere else (link or short name)`);
  }
  for (const d of env.denyDirs) {
    const dr = realOrSelf(d);
    if (isInside(d, abs) || isInside(dr, abs) || isInside(d, real) || isInside(dr, real)) throw new ToolError(`${raw}: is not available to the crew`);
  }
  if (isSecretFile(rel) || isSecretFile(path.relative(realRoot, real))) throw new ToolError(`${raw}: may hold secrets and is not shared`);
  return abs;
}

const SECRET_NAME = [
  /^\.env/i, // .env, .env.local, .envrc
  /^env\.(?:production|prod|local|development|dev|staging|test)\b/i,
  /\.env$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)/i,
  /\.(?:pem|key|pfx|p12|jks|keystore|ppk|kdbx|gpg|asc)$/i,
  /^\.(?:npmrc|netrc|pypirc|git-credentials|htpasswd|pgpass|my\.cnf)$/i,
  /\.(?:tfvars|tfstate)(?:\.|$)/i,
  /^credentials?(?:\.|$)/i,
  /secret/i,
  /^(?:service[-_]?account|gcloud|firebase-adminsdk).*\.json$/i
];
/** Folders whose whole content is secret. */
const SECRET_DIRS = new Set(['.git', '.ssh', '.aws', '.gnupg', '.azure', '.kube', '.gcloud']);

function normSegment(seg: string): string {
  // NTFS ignores a trailing ":stream" and trailing dots and spaces.
  return (seg.split(':')[0] ?? '').replace(/[. ]+$/, '').toLowerCase();
}

/** Files whose content must never go to a model. Works on a written path or a real path. */
export function isSecretFile(p: string): boolean {
  const segs = p.split(/[\\/]+/).map(normSegment).filter(Boolean);
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i] as string;
    if (SECRET_DIRS.has(s)) return true;
    if (s === 'auth' && i > 0 && segs[i - 1] === '.director-cut') return true;
    if (s === '.docker' && segs[i + 1] === 'config.json') return true;
    if (SECRET_NAME.some((re) => re.test(s))) return true;
  }
  return false;
}
export function sceneSummary(s: Scene): Record<string, unknown> {
  const out: Record<string, unknown> = { id: s.id, title: s.title, kind: s.kind, seconds: s.seconds, narration: s.narration };
  if (s.notes) out.notes = s.notes;
  if (s.url) out.url = s.url;
  if (s.steps) out.steps = s.steps;
  if (s.roadmap) out.roadmap = true;
  return out;
}
