// analyze_project: a local, deterministic scan of a project (no model, no network).
// Port of the behaviour of the earlier Python analyzer: README, package scripts, dev server,
// pages, routes and a feature list. Adds a git range input: changed files and commit messages.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { resolveWorkspacePath, isSecretFile, type ToolEnv } from './env';
import { isInside } from '../../core/paths';
import { ToolError, type ToolDef } from '../toolRegistry';

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', '.nuxt', 'output', 'out', 'coverage', '.turbo',
  'tests', 'test', '__tests__', 'fixtures', '__fixtures__', '.director-cut'
]);
// README headings that describe the project, not a feature worth showing.
const SKIP_HEADING =
  /\b(setup|set up|install(?:ation|ing)?|getting started|requirements?|prerequisites?|tests?|testing|licen[cs]es?|contribut\w*|changelog|release notes|code of conduct|development|building|build from source|badges?|table of contents|contents|acknowledg\w+|credits|authors?|sponsors?|funding|security|support|faq|troubleshooting)\b/i;
const MAX_FILES = 5000;
const MAX_READ = 200_000;
const README_NAMES = ['readme.md', 'readme.rst', 'readme.txt', 'readme'];
const DEV_SCRIPTS = ['dev', 'start', 'serve', 'develop'];
const DEFAULT_PORTS: Array<[string, number]> = [
  ['next', 3000], ['react-scripts', 3000], ['vite', 5173], ['nuxt', 3000], ['flask', 5000], ['uvicorn', 8000], ['django', 8000], ['express', 3000]
];
const HOST = '127.0.0.1';
const PAGE_EXT = new Set(['.html', '.htm', '.jsx', '.tsx', '.vue', '.svelte']);
const SKIP_PAGE_NAMES = new Set(['_app', '_document', 'layout', '_layout']);
const PORT_RX = /(?:--port|-p)[ =](\d{2,5})|PORT=(\d{2,5})/;
const CODE_EXT = new Set(['.js', '.ts', '.mjs', '.cjs', '.py', '.jsx', '.tsx']);

export interface GitRangeInput {
  range?: string;
  changedFiles: string[];
  commits: string[];
}

export interface Analysis {
  name: string;
  description: string;
  readme: { path?: string; title?: string; summary?: string; headings?: string[] };
  packageScripts: Record<string, string>;
  dependencies: string[];
  devServer: { command?: string; script?: string; port?: number | null; url?: string };
  pages: Array<{ file: string; route: string }>;
  routes: Array<{ method: string; path: string; file: string; framework: string }>;
  features: Array<{ name: string; source: string }>;
  fileCount: number;
  git?: { range?: string; commits: string[]; changedFiles: string[]; areas: Array<{ area: string; files: number }>; changedPages: string[]; changedRoutes: string[] };
}

/** Reads a regular file. A link (symlink or junction), a secret file or anything else is read as empty text. */
async function readText(p: string): Promise<string> {
  try {
    const lst = await fsp.lstat(p);
    if (lst.isSymbolicLink() || !lst.isFile() || isSecretFile(path.basename(p))) return '';
    const fh = await fsp.open(p, 'r');
    try {
      const buf = Buffer.alloc(MAX_READ);
      const { bytesRead } = await fh.read(buf, 0, MAX_READ, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      await fh.close();
    }
  } catch {
    return '';
  }
}

async function walk(root: string, skipAbs: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  const visit = async (dir: string, rel: string): Promise<void> => {
    if (out.length >= MAX_FILES) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        const sub = path.join(dir, e.name);
        if (!SKIP_DIRS.has(e.name) && !skipAbs.some((d) => isInside(d, sub))) await visit(sub, r);
      } else if (e.isFile()) {
        out.push(r);
      }
    }
  };
  await visit(root, '');
  return out;
}

async function findReadme(root: string): Promise<Analysis['readme']> {
  const names = (await fsp.readdir(root)).sort();
  for (const n of names) {
    if (!README_NAMES.includes(n.toLowerCase())) continue;
    const text = await readText(path.join(root, n));
    let title = '';
    const headings: string[] = [];
    for (const line of text.split(/\r?\n/)) {
      const m = /^(#{1,3})\s+(.*\S)/.exec(line);
      if (!m || !m[1] || !m[2]) continue;
      if (!title && m[1].length === 1) title = m[2];
      else if (!SKIP_HEADING.test(m[2])) headings.push(m[2]);
    }
    const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(#|\[!|!\[|```)/.test(x));
    return { path: n, title, summary: (paras[0] ?? '').slice(0, 500), headings: headings.slice(0, 30) };
  }
  return {};
}

interface Pkg {
  name: string;
  description: string;
  scripts: Record<string, string>;
  dependencies: string[];
}

async function readPackage(root: string): Promise<Pkg | undefined> {
  const text = await readText(path.join(root, 'package.json'));
  if (!text) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const d = data as Record<string, unknown>;
  const deps = new Set<string>();
  for (const k of ['dependencies', 'devDependencies']) {
    const v = d[k];
    if (typeof v === 'object' && v !== null) for (const name of Object.keys(v)) deps.add(name);
  }
  const scripts: Record<string, string> = {};
  if (typeof d.scripts === 'object' && d.scripts !== null) {
    for (const [k, v] of Object.entries(d.scripts)) if (typeof v === 'string') scripts[k] = v;
  }
  return {
    name: typeof d.name === 'string' ? d.name : '',
    description: typeof d.description === 'string' ? d.description : '',
    scripts,
    dependencies: [...deps].sort()
  };
}

function dev(command: string, port: number | null, script = ''): Analysis['devServer'] {
  return { command, script, port, url: port ? `http://${HOST}:${port}` : '' };
}

async function detectDevServer(root: string, pkg: Pkg | undefined): Promise<Analysis['devServer']> {
  const scripts = pkg?.scripts ?? {};
  const deps = new Set(pkg?.dependencies ?? []);
  for (const name of DEV_SCRIPTS) {
    const cmd = scripts[name];
    if (cmd === undefined) continue;
    let port: number | null = null;
    const m = PORT_RX.exec(cmd);
    if (m) port = Number(m[1] ?? m[2]);
    if (port === null) {
      for (const [key, dp] of DEFAULT_PORTS) {
        if (deps.has(key) || cmd.includes(key)) {
          port = dp;
          break;
        }
      }
    }
    return dev(`npm run ${name}`, port, cmd);
  }
  const py = ((await readText(path.join(root, 'requirements.txt'))) + ' ' + (await readText(path.join(root, 'pyproject.toml')))).toLowerCase();
  const has = async (f: string): Promise<boolean> => fsp.stat(path.join(root, f)).then((s) => s.isFile(), () => false);
  if (await has('manage.py')) return dev('python manage.py runserver', 8000);
  if (py.includes('fastapi') || py.includes('uvicorn')) return dev('uvicorn main:app --reload', 8000);
  if (py.includes('flask')) return dev('flask run', 5000);
  for (const f of ['index.html', 'public/index.html']) if (await has(f)) return dev('python -m http.server 8000', 8000);
  return {};
}

function pageRoute(rel: string): string | undefined {
  const parts = rel.split('/');
  for (const base of ['app', 'pages', 'src/pages', 'src/app', 'src/routes', 'routes']) {
    const bp = base.split('/');
    if (parts.slice(0, bp.length).join('/') === base && parts.length > bp.length) {
      const sub = parts.slice(bp.length);
      const last = sub[sub.length - 1] ?? '';
      const stem = path.posix.parse(last).name;
      if ((base === 'app' || base === 'src/app') && stem !== 'page') return undefined;
      if (SKIP_PAGE_NAMES.has(stem) || sub[0] === 'api') return undefined;
      const segs = sub.slice(0, -1).filter((s) => !(s.startsWith('(') && s.endsWith(')')));
      if (!['page', 'index', '+page'].includes(stem)) segs.push(stem);
      return `/${segs.join('/')}`;
    }
  }
  return undefined;
}

const EXPRESS = /\b(?:app|router)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g;
const FLASK = /@\w+\.route\(\s*['"]([^'"]+)['"](?:\s*,\s*methods\s*=\s*\[([^\]]*)\])?/g;
const FASTAPI = /@\w+\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g;

function scanRoutes(rel: string, ext: string, text: string): Analysis['routes'] {
  const out: Analysis['routes'] = [];
  if (ext === '.py') {
    for (const m of text.matchAll(FLASK)) {
      const method = m[2] ? m[2].replace(/['"\s]/g, '').toUpperCase() : 'GET';
      out.push({ method, path: m[1] ?? '', file: rel, framework: 'flask' });
    }
    for (const m of text.matchAll(FASTAPI)) out.push({ method: (m[1] ?? '').toUpperCase(), path: m[2] ?? '', file: rel, framework: 'fastapi' });
  } else {
    for (const m of text.matchAll(EXPRESS)) out.push({ method: (m[1] ?? '').toUpperCase(), path: m[2] ?? '', file: rel, framework: 'express' });
  }
  return out;
}

async function findPagesAndRoutes(root: string, files: string[]): Promise<Pick<Analysis, 'pages' | 'routes'>> {
  const pages: Analysis['pages'] = [];
  const routes: Analysis['routes'] = [];
  for (const rel of files) {
    const ext = path.posix.extname(rel).toLowerCase();
    if (PAGE_EXT.has(ext)) {
      const route = pageRoute(rel);
      if (route !== undefined) pages.push({ file: rel, route });
      else if (ext === '.html' || ext === '.htm') pages.push({ file: rel, route: `/${rel}` });
    }
    if (CODE_EXT.has(ext)) {
      if (rel.includes('.test.') || rel.startsWith('tests/')) continue;
      if (isSecretFile(rel)) continue;
      routes.push(...scanRoutes(rel, ext, await readText(path.join(root, rel))));
      const m = /(?:^|\/)(?:app|pages)\/api\/(.+)$/.exec(rel);
      if (m?.[1] && (ext === '.js' || ext === '.ts')) {
        const segs = m[1].split('/');
        const stem = path.posix.parse(segs[segs.length - 1] ?? '').name;
        const head = segs.slice(0, -1);
        if (stem !== 'route' && stem !== 'index') head.push(stem);
        routes.push({ method: 'ANY', path: `/api/${head.join('/')}`, file: rel, framework: 'next' });
      }
    }
  }
  const seen = new Set<string>();
  return {
    pages,
    routes: routes.filter((r) => {
      const k = `${r.method} ${r.path} ${r.file}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
  };
}

function deriveFeatures(readme: Analysis['readme'], pages: Analysis['pages'], routes: Analysis['routes']): Analysis['features'] {
  const feats: Analysis['features'] = [];
  for (const h of readme.headings ?? []) {
    if (!/install|licen|contribut|setup|usage|test/i.test(h)) feats.push({ name: h, source: 'readme' });
  }
  for (const p of pages) feats.push({ name: `Page ${p.route}`, source: p.file });
  for (const r of routes) feats.push({ name: `${r.method} ${r.path}`, source: r.file });
  return feats.slice(0, 40);
}

/** Scans `root`. Throws when it is not a folder. */
export async function analyzeProject(root: string, gitRange?: GitRangeInput, skipAbs: readonly string[] = []): Promise<Analysis> {
  const st = await fsp.stat(root).catch(() => undefined);
  if (!st?.isDirectory()) throw new Error(`project path not found: ${path.basename(root)}`);
  const files = await walk(root, skipAbs);
  const readme = await findReadme(root);
  const pkg = await readPackage(root);
  const pr = await findPagesAndRoutes(root, files);
  const analysis: Analysis = {
    name: pkg?.name || readme.title || path.basename(root),
    description: pkg?.description || readme.summary || '',
    readme,
    packageScripts: pkg?.scripts ?? {},
    dependencies: pkg?.dependencies ?? [],
    devServer: await detectDevServer(root, pkg),
    pages: pr.pages,
    routes: pr.routes,
    features: deriveFeatures(readme, pr.pages, pr.routes),
    fileCount: files.length
  };
  if (gitRange) {
    const changed = gitRange.changedFiles.map((f) => f.replace(/\\/g, '/')).filter((f) => !isSecretFile(f));
    const areas = new Map<string, number>();
    for (const f of changed) {
      const top = f.includes('/') ? (f.split('/')[0] ?? '.') : '.';
      areas.set(top, (areas.get(top) ?? 0) + 1);
    }
    const changedSet = new Set(changed);
    const commits = gitRange.commits.map((c) => c.trim().split(/\r?\n/)[0] ?? '').filter(Boolean).slice(0, 50);
    analysis.git = {
      ...(gitRange.range ? { range: gitRange.range } : {}),
      commits,
      changedFiles: changed.slice(0, 200),
      areas: [...areas.entries()].map(([area, n]) => ({ area, files: n })).sort((a, b) => b.files - a.files).slice(0, 20),
      changedPages: pr.pages.filter((p) => changedSet.has(p.file)).map((p) => p.route),
      changedRoutes: pr.routes.filter((r) => changedSet.has(r.file)).map((r) => `${r.method} ${r.path}`)
    };
    // What changed is what the video is about: put it first.
    analysis.features = [
      ...commits.slice(0, 15).map((c) => ({ name: c, source: 'git' })),
      ...analysis.features
    ].slice(0, 50);
  }
  return analysis;
}

export function analyzeProjectTool(env: ToolEnv): ToolDef {
  return {
    name: 'analyze_project',
    untrusted: true,
    description:
      'Scans the job source locally: README headings, dev server command and URL, pages, routes and features. For a git range source it also lists commit subjects and changed files. Read-only, no network.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, additionalProperties: false },
    roles: ['director'],
    async handler(input, ctx) {
      const state = await env.store.get(ctx.jobId);
      const src = state.brief.source;
      const rel = typeof input.path === 'string' && input.path.trim() ? input.path : src.type === 'folder' && src.value ? src.value : '.';
      const abs = resolveWorkspacePath(env, rel);
      ctx.reads?.add(`${path.relative(env.workspaceRoot, abs).split(path.sep).join('/') || '.'}/ (analyzed)`);
      let gitRange: GitRangeInput | undefined;
      if (src.type === 'gitRange') {
        const file = path.join(env.store.jobDir(ctx.jobId), 'git-range.json');
        const raw = await fsp.readFile(file, 'utf8').catch(() => '');
        if (raw) {
          try {
            gitRange = JSON.parse(raw) as GitRangeInput;
          } catch {
            gitRange = undefined;
          }
        }
        if (!gitRange) gitRange = { range: src.range ?? src.value, changedFiles: [], commits: [] };
      }
      try {
        return JSON.stringify(await analyzeProject(abs, gitRange, env.denyDirs), null, 2);
      } catch (err) {
        throw new ToolError(`path: ${(err as Error).message}`);
      }
    }
  };
}
