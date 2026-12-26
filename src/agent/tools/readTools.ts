// get_job, read_file, list_files, list_artifacts: read-only tools. Everything they return is redacted
// by the registry, and file access is confined to the workspace.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { sceneSummary, isSecretFile, resolveWorkspacePath, type ToolEnv } from './env';
import { ToolError, type ToolDef } from '../toolRegistry';

const MAX_READ_BYTES = 64 * 1024;
const HARD_READ_BYTES = 200 * 1024;
const MAX_LIST = 400;
const SKIP_LIST = new Set(['node_modules', '.git', '.director-cut', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.turbo', '__pycache__', '.venv', 'venv', 'runtime']);

function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0] as number;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j] as number;
      prev[j] = Math.min(up + 1, (prev[j - 1] as number) + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length] as number;
}

/**
 * Text for a path that does not exist: the closest names in the nearest folder that does exist (up to 5), so the model
 * corrects itself in one round. Only names the file tools would allow are shown (deny folders, secrets, build output).
 */
export async function closestExisting(env: Pick<ToolEnv, 'workspaceRoot' | 'denyDirs'>, abs: string): Promise<string> {
  let dir = abs;
  const missing: string[] = [];
  while (dir !== env.workspaceRoot && dir !== path.dirname(dir)) {
    try {
      if ((await fsp.stat(dir)).isDirectory()) break;
    } catch {
      // keep walking up
    }
    missing.unshift(path.basename(dir));
    dir = path.dirname(dir);
  }
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return '';
  }
  const want = (missing[0] ?? '').toLowerCase();
  const wantStem = want.replace(/\.[^.]*$/, '');
  const allowed = entries.filter((e) => {
    if (e.isDirectory() && SKIP_LIST.has(e.name)) return false;
    if (!e.isFile() && !e.isDirectory()) return false;
    try {
      resolveWorkspacePath(env, path.join(dir, e.name));
      return true;
    } catch {
      return false;
    }
  });
  const scored = allowed
    .map((e) => {
      const name = e.name.toLowerCase();
      const stem = name.replace(/\.[^.]*$/, '');
      const near = name.includes(want) || want.includes(name) || (wantStem.length > 1 && (stem.includes(wantStem) || wantStem.includes(stem)));
      return { e, score: near ? 0 : distance(want, name) };
    })
    .sort((a, b) => a.score - b.score || a.e.name.localeCompare(b.e.name));
  const similar = scored.filter((x) => x.score <= Math.max(2, Math.floor(want.length / 3)));
  const pick = (similar.length > 0 ? similar : scored).slice(0, 5);
  if (pick.length === 0) return '';
  const rel = path.relative(env.workspaceRoot, dir).split(path.sep).join('/');
  const show = pick.map((x) => `${rel ? `${rel}/` : ''}${x.e.name}${x.e.isDirectory() ? '/' : ''}`);
  const where = missing.length > 1 ? ` ("${missing[0]}" is missing, so nothing below it exists)` : '';
  return ` ${similar.length > 0 ? 'Closest existing' : `Existing in ${rel || '.'}/`}${where}: ${show.join(', ')}`;
}
export function getJobTool(env: ToolEnv): ToolDef {
  return {
    name: 'get_job',
    untrusted: true,
    description: 'Returns the job: status, brief, storyboard version, every scene with its state, pending requests and allowed third-party hosts.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    roles: ['director', 'capture', 'voiceover', 'scene-builder', 'chat'],
    async handler(_input, ctx) {
      const state = await env.store.get(ctx.jobId);
      const sb = state.storyboardVersion > 0 ? await env.store.getStoryboard(ctx.jobId) : undefined;
      const out: Record<string, unknown> = {
        id: state.id,
        title: state.title,
        status: state.status,
        storyboardVersion: state.storyboardVersion,
        brief: state.brief,
        thirdPartyHosts: state.thirdPartyOk,
        requests: state.requests,
        scenes: (sb?.scenes ?? []).map((s) => ({ ...sceneSummary(s), state: state.scenes[s.id] ?? null }))
      };
      if (ctx.sceneId) out.focusScene = ctx.sceneId;
      if (state.error) out.error = state.error;
      return JSON.stringify(out, null, 2);
    }
  };
}

export function readFileTool(env: ToolEnv): ToolDef {
  return {
    name: 'read_file',
    untrusted: true,
    description: 'Reads a text file inside the workspace (path relative to the workspace root). Large files are cut. Secret files are refused.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', minLength: 1 }, maxBytes: { type: 'integer', minimum: 1, maximum: HARD_READ_BYTES } },
      required: ['path'],
      additionalProperties: false
    },
    roles: ['director', 'capture', 'voiceover', 'scene-builder'],
    async handler(input, ctx) {
      const rel = String(input.path);
      const abs = resolveWorkspacePath(env, rel);
      ctx.reads?.add(path.relative(env.workspaceRoot, abs).split(path.sep).join('/'));
      if (isSecretFile(path.relative(env.workspaceRoot, abs))) throw new ToolError(`path: ${rel} may hold secrets and is not shared`);
      let st;
      try {
        st = await fsp.stat(abs);
      } catch {
        throw new ToolError(`path: ${rel} does not exist.${await closestExisting(env, abs)}`);
      }
      if (!st.isFile()) throw new ToolError(`path: ${rel} is not a file. Use list_files for folders.`);
      const limit = Math.min(typeof input.maxBytes === 'number' ? input.maxBytes : MAX_READ_BYTES, HARD_READ_BYTES);
      const fh = await fsp.open(abs, 'r');
      try {
        const buf = Buffer.alloc(Math.min(st.size, limit));
        await fh.read(buf, 0, buf.length, 0);
        if (buf.includes(0)) throw new ToolError(`path: ${rel} is a binary file`);
        const text = buf.toString('utf8');
        return st.size > limit ? `${text}\n[file cut: showing ${limit} of ${st.size} bytes]` : text;
      } finally {
        await fh.close();
      }
    }
  };
}

async function listDir(root: string, rel: string, depth: number, out: string[]): Promise<void> {
  if (out.length >= MAX_LIST) return;
  let entries;
  try {
    entries = await fsp.readdir(path.join(root, rel), { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    if (out.length >= MAX_LIST) return;
    if (e.isDirectory() && SKIP_LIST.has(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (isSecretFile(r)) continue;
    if (e.isDirectory()) {
      out.push(`${r}/`);
      if (depth > 1) await listDir(root, r, depth - 1, out);
    } else if (e.isFile()) {
      out.push(r);
    }
  }
}

export function listFilesTool(env: ToolEnv): ToolDef {
  return {
    name: 'list_files',
    untrusted: true,
    description: 'Lists files and folders under a workspace folder (default the root), up to 3 levels deep. Skips node_modules, .git and build output.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, depth: { type: 'integer', minimum: 1, maximum: 3 } },
      additionalProperties: false
    },
    roles: ['director', 'scene-builder'],
    async handler(input, ctx) {
      const rel = typeof input.path === 'string' ? input.path : '.';
      const abs = resolveWorkspacePath(env, rel);
      ctx.reads?.add(`${path.relative(env.workspaceRoot, abs).split(path.sep).join('/') || '.'}/`);
      let st;
      try {
        st = await fsp.stat(abs);
      } catch {
        throw new ToolError(`path: ${rel} does not exist.${await closestExisting(env, abs)}`);
      }
      if (!st.isDirectory()) throw new ToolError(`path: ${rel} is not a folder`);
      const out: string[] = [];
      await listDir(abs, '', typeof input.depth === 'number' ? input.depth : 2, out);
      return out.length === 0 ? '(empty)' : out.join('\n') + (out.length >= MAX_LIST ? `\n[list cut at ${MAX_LIST} entries]` : '');
    }
  };
}

async function walkFiles(dir: string, base: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walkFiles(full, base, out);
    else if (e.isFile()) {
      const st = await fsp.stat(full);
      out.push(`${path.relative(base, full).split(path.sep).join('/')} (${st.size} bytes)`);
    }
  }
}

export function listArtifactsTool(env: ToolEnv): ToolDef {
  return {
    name: 'list_artifacts',
    description:
      'Lists the files of this job. With sceneId: the open build folder (.building) and the latest committed version of that scene. Without: the job folder summary and the output folder.',
    inputSchema: { type: 'object', properties: { sceneId: { type: 'string' } }, additionalProperties: false },
    roles: ['capture', 'voiceover', 'scene-builder', 'chat', 'director'],
    async handler(input, ctx) {
      const jobDir = env.store.jobDir(ctx.jobId);
      const sceneId = typeof input.sceneId === 'string' ? input.sceneId : ctx.sceneId;
      const lines: string[] = [];
      if (sceneId) {
        let root: string;
        try {
          root = env.store.sceneRoot(ctx.jobId, sceneId);
        } catch (err) {
          throw new ToolError(`sceneId: ${(err as Error).message}`);
        }
        await walkFiles(root, jobDir, lines);
        return lines.length === 0 ? `No files for scene ${sceneId} yet.` : lines.join('\n');
      }
      for (const sub of ['out', 'storyboard.versions', 'explore']) await walkFiles(path.join(jobDir, sub), jobDir, lines);
      const scenesDir = path.join(jobDir, 'scenes');
      try {
        for (const e of await fsp.readdir(scenesDir, { withFileTypes: true })) {
          if (!e.isDirectory()) continue;
          const versions = (await fsp.readdir(path.join(scenesDir, e.name))).filter((n) => /^v\d+$/.test(n));
          lines.push(`scenes/${e.name}: versions ${versions.join(', ') || 'none'}`);
        }
      } catch {
        // no scenes yet
      }
      return lines.length === 0 ? 'No files yet.' : lines.join('\n');
    }
  };
}
