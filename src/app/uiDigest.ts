// A short, deterministic text about the real product UI (no model call), built from the project files. The scene
// builder gets it so it stops exploring the project to find component names, colours and labels.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { isSecretFile } from '../agent/tools/env';

/** Longest digest text. */
export const DIGEST_MAX_CHARS = 2500;
const MAX_FILES = 40;
const MAX_LABELS = 25;
const MAX_TOKENS = 20;
const MAX_COMPONENTS_PER_FILE = 4;

/** Folders that usually hold UI source, checked in this order. */
export const UI_DIRS = ['webview/src', 'src/ui', 'src/components', 'src/pages', 'src/views', 'src/renderer', 'app', 'components', 'pages', 'ui'];
const SKIP = new Set(['node_modules', '.git', '.director-cut', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.turbo', '__pycache__', '.venv', 'venv', 'runtime']);
const UI_EXT = /\.(?:tsx|jsx|vue|svelte|css|html)$/i;
const MAX_DEPTH = 3;

/** What the digest needs from the file system. Paths are relative to the project root, with `/`. */
export interface DigestReader {
  /** Entries of a folder, or [] when it does not exist. */
  list(dir: string): Promise<Array<{ name: string; dir: boolean }>>;
  read(file: string): Promise<string | undefined>;
  mtimeMs(file: string): Promise<number>;
}

export interface UiScan {
  topFolders: string[];
  /** UI files, sorted. */
  files: string[];
  /** Newest modified time of the UI files. */
  newest: number;
}

export function fsReader(root: string): DigestReader {
  const abs = (p: string): string => path.join(root, ...p.split('/').filter(Boolean));
  return {
    async list(dir) {
      try {
        return (await fsp.readdir(abs(dir), { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })).sort((a, b) => a.name.localeCompare(b.name));
      } catch {
        return [];
      }
    },
    async read(file) {
      try {
        const st = await fsp.stat(abs(file));
        if (!st.isFile() || st.size > 400 * 1024) return undefined;
        return await fsp.readFile(abs(file), 'utf8');
      } catch {
        return undefined;
      }
    },
    async mtimeMs(file) {
      try {
        return (await fsp.stat(abs(file))).mtimeMs;
      } catch {
        return 0;
      }
    }
  };
}

async function walk(r: DigestReader, dir: string, depth: number, out: string[]): Promise<void> {
  for (const e of await r.list(dir)) {
    const rel = `${dir}/${e.name}`;
    if (isSecretFile(rel)) continue;
    if (e.dir) {
      if (!SKIP.has(e.name) && depth < MAX_DEPTH) await walk(r, rel, depth + 1, out);
    } else if (UI_EXT.test(e.name)) {
      out.push(rel);
    }
  }
}

/** The UI files of the project and the newest modified time among them. Cheap: folder listings and stats only. */
export async function scanUi(r: DigestReader): Promise<UiScan> {
  const top = (await r.list('')).filter((e) => e.dir && !SKIP.has(e.name) && !e.name.startsWith('.')).map((e) => `${e.name}/`);
  const files: string[] = [];
  for (const d of UI_DIRS) await walk(r, d, 1, files);
  const unique = [...new Set(files)].sort();
  let newest = 0;
  for (const f of unique) newest = Math.max(newest, await r.mtimeMs(f));
  return { topFolders: top, files: unique, newest };
}

function uniq(items: string[], max: number): string[] {
  return [...new Set(items.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, max);
}

/** Exported component names of one source text. */
export function componentNames(text: string): string[] {
  const names: string[] = [];
  const re = /export\s+(?:default\s+)?(?:async\s+)?(?:function|const|class)\s+([A-Z][A-Za-z0-9_]*)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) names.push(m[1] as string);
  return uniq(names, MAX_COMPONENTS_PER_FILE);
}

/** Visible labels: text between tags, title/aria-label/placeholder/label attributes. */
export function labelsOf(text: string): string[] {
  const out: string[] = [];
  const grab = (re: RegExp): void => {
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const s = (m[1] ?? '').trim();
      if (s.length >= 2 && s.length <= 40 && /[A-Za-z]/.test(s) && !/[{}=;()]/.test(s)) out.push(s);
    }
  };
  grab(/>([^<>{}\n]{2,40})</g);
  grab(/\b(?:title|aria-label|placeholder|label)="([^"{}\n]{2,40})"/g);
  return out;
}

/** `--name: value` lines and the first font-family of a stylesheet. */
export function cssTokens(css: string): { tokens: string[]; font: string } {
  const tokens: string[] = [];
  const re = /(--[\w-]+)\s*:\s*([^;}\n]+)/g;
  for (let m = re.exec(css); m; m = re.exec(css)) tokens.push(`${m[1]}: ${(m[2] as string).trim()}`);
  const font = /font-family\s*:\s*([^;}\n]+)/i.exec(css)?.[1]?.trim() ?? '';
  return { tokens: uniq(tokens, MAX_TOKENS), font };
}

function mainStylesheet(files: string[]): string | undefined {
  const css = files.filter((f) => f.endsWith('.css'));
  return css.find((f) => /(?:^|\/)(?:index|main|app|styles?|global|globals|theme)\.css$/i.test(f)) ?? css[0];
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 20).trimEnd()}\n[digest cut]`;
}

/** Builds the digest text from a scan. Same project files give the same text. */
export async function buildDigest(r: DigestReader, scan: UiScan): Promise<string> {
  const lines: string[] = [];
  lines.push(`Top-level folders: ${scan.topFolders.join(' ') || '(none)'}`);
  if (scan.files.length === 0) {
    lines.push('No UI source folder was found (looked in: ' + UI_DIRS.join(', ') + '). Use the screenshots and the brief.');
    return cut(lines.join('\n'), DIGEST_MAX_CHARS);
  }
  const shown = scan.files.slice(0, MAX_FILES);
  lines.push(`UI files (${scan.files.length}${scan.files.length > shown.length ? `, first ${shown.length}` : ''}):`);
  const labels: string[] = [];
  for (const f of shown) {
    const code = /\.(?:tsx|jsx|vue|svelte)$/i.test(f);
    const text = code ? await r.read(f) : undefined;
    const names = text ? componentNames(text) : [];
    lines.push(`- ${f}${names.length ? ` (${names.join(', ')})` : ''}`);
    if (text) labels.push(...labelsOf(text));
  }
  const sheet = mainStylesheet(scan.files);
  const css = sheet ? await r.read(sheet) : undefined;
  if (sheet && css) {
    const { tokens, font } = cssTokens(css);
    lines.push(`Main stylesheet ${sheet}:`);
    if (font) lines.push(`font-family: ${font}`);
    if (tokens.length) lines.push(tokens.join('\n'));
  }
  const shownLabels = uniq(labels, MAX_LABELS);
  if (shownLabels.length) lines.push(`Visible labels: ${shownLabels.map((l) => `"${l}"`).join(', ')}`);
  return cut(lines.join('\n'), DIGEST_MAX_CHARS);
}

export interface DigestFiles {
  read(file: string): Promise<string | undefined>;
  write(file: string, text: string): Promise<void>;
}

/** Cached digest: reused while the newest UI file time and the file count are the same. */
export async function cachedDigest(r: DigestReader, cache: DigestFiles, cacheFile: string): Promise<{ text: string; reused: boolean; files: number }> {
  const scan = await scanUi(r);
  const key = `# ui-digest key=${Math.round(scan.newest)}:${scan.files.length}`;
  const old = await cache.read(cacheFile);
  if (old?.startsWith(`${key}\n`)) return { text: old.slice(key.length + 1), reused: true, files: scan.files.length };
  const text = await buildDigest(r, scan);
  await cache.write(cacheFile, `${key}\n${text}`);
  return { text, reused: false, files: scan.files.length };
}
