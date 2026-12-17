// What the tools need from the host. The app layer builds one of these.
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
  /** Writes Scene.tsx into the open build, checks it and returns the report for the model. */
  writeScene(jobId: string, sceneId: string, sceneTsx: string, data: Record<string, unknown> | undefined, signal: AbortSignal): Promise<string>;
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

/** Maps a tool path (relative, or absolute inside the workspace) to an absolute path inside the workspace. */
export function resolveWorkspacePath(env: Pick<ToolEnv, 'workspaceRoot' | 'denyDirs'>, p: string): string {
  const raw = p.trim() === '' ? '.' : p.trim();
  let abs: string;
  try {
    if (path.isAbsolute(raw)) {
      if (!isInside(env.workspaceRoot, raw)) throw new ToolError(`${raw}: is outside the workspace`);
      abs = resolveInside(env.workspaceRoot, path.relative(env.workspaceRoot, raw) || '.');
    } else {
      abs = resolveInside(env.workspaceRoot, raw);
    }
  } catch (err) {
    if (err instanceof ToolError) throw err;
    throw new ToolError(`${raw}: ${(err as Error).message}`);
  }
  for (const d of env.denyDirs) {
    if (isInside(d, abs)) throw new ToolError(`${raw}: is not available to the crew`);
  }
  return abs;
}

const SECRET_FILE = /(^|[\\/])(\.env(\.[^\\/]*)?|id_rsa[^\\/]*|id_ed25519[^\\/]*|[^\\/]+\.(pem|key|pfx|p12)|\.npmrc|\.netrc)$/i;
const GIT_DIR = /(^|[\\/])\.git([\\/]|$)/;

/** Files whose content must never go to a model. */
export function isSecretFile(p: string): boolean {
  return SECRET_FILE.test(p) || GIT_DIR.test(p);
}

export function sceneSummary(s: Scene): Record<string, unknown> {
  const out: Record<string, unknown> = { id: s.id, title: s.title, kind: s.kind, seconds: s.seconds, narration: s.narration };
  if (s.notes) out.notes = s.notes;
  if (s.url) out.url = s.url;
  if (s.steps) out.steps = s.steps;
  if (s.roadmap) out.roadmap = true;
  return out;
}
