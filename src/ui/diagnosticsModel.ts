// Maps config and storyboard problems to editor ranges. Pure, no `vscode` import.
import path from 'node:path';
import type { ConfigDiagnostic } from '../core/config';
import { SchemaError, parseStoryboard } from '../core/schemas';

/** Path equality as the OS sees it: case-insensitive on Windows (drive letters differ between APIs). */
export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const norm = (p: string) => (platform === 'win32' ? path.win32.resolve(p).toLowerCase() : path.resolve(p));
  return norm(a) === norm(b);
}

export interface Span {
  severity: 'error' | 'warning';
  message: string;
  /** All 0-based. */
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

function lineAt(lines: string[], n: number): string {
  return lines[Math.min(Math.max(n, 0), Math.max(lines.length - 1, 0))] ?? '';
}

/** Extends from the start column to the end of the word (a key or a value), or the rest of the line. */
function span(lines: string[], line: number, column: number, severity: 'error' | 'warning', message: string): Span {
  const text = lineAt(lines, line);
  const l = Math.min(Math.max(line, 0), Math.max(lines.length - 1, 0));
  const col = Math.min(Math.max(column, 0), text.length);
  const rest = text.slice(col);
  const word = /^[^\s:,#]+/.exec(rest);
  const end = word ? col + word[0].length : Math.max(text.trimEnd().length, col + 1);
  return { severity, message, startLine: l, startColumn: col, endLine: l, endColumn: Math.max(end, col + 1) };
}

export function configSpans(diagnostics: readonly ConfigDiagnostic[], text: string): Span[] {
  const lines = text.split(/\r?\n/);
  return diagnostics.map((d) => span(lines, d.line, d.column, d.severity, d.message));
}

function jsonErrorPosition(message: string, text: string): { line: number; column: number } {
  const lc = /line (\d+) column (\d+)/.exec(message);
  if (lc) return { line: Number(lc[1]) - 1, column: Number(lc[2]) - 1 };
  const pos = /position (\d+)/.exec(message);
  if (pos) {
    const before = text.slice(0, Number(pos[1]));
    const ls = before.split('\n');
    return { line: ls.length - 1, column: (ls[ls.length - 1] ?? '').length };
  }
  return { line: 0, column: 0 };
}

/** Line of the i-th scene object in a storyboard.json, found by counting `"id"` keys inside `"scenes"`. */
function sceneLine(lines: string[], index: number): number {
  let inScenes = false;
  let seen = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] ?? '';
    if (/"scenes"\s*:/.test(l)) inScenes = true;
    if (inScenes && /"id"\s*:/.test(l)) {
      seen++;
      if (seen === index) return i;
    }
  }
  return 0;
}

/** One scene type-check problem as the service reports it: absolute file, 1-based line and column. */
export interface TypeIssueInput {
  file: string;
  line: number;
  column: number;
  message: string;
}

/** What to change in the Problems panel after one scene's type check: files to set (with spans) and files to clear. */
export interface TypeDiagnosticsChange {
  set: Map<string, Span[]>;
  clear: string[];
}

/**
 * Tracks which files carry type errors for each scene of each job, so a newer check (a fix, a new version,
 * a build folder that moved) replaces what the older one showed. Pure, so it is unit tested.
 */
export class TypeIssueTracker {
  /** `jobId/sceneId` -> files with spans. */
  private readonly byScene = new Map<string, Map<string, Span[]>>();

  update(jobId: string, sceneId: string, issues: readonly TypeIssueInput[]): TypeDiagnosticsChange {
    const key = `${jobId}/${sceneId}`;
    const before = this.byScene.get(key) ?? new Map<string, Span[]>();
    const next = new Map<string, Span[]>();
    for (const i of issues) {
      const line = Math.max(0, i.line - 1);
      const col = Math.max(0, i.column - 1);
      const spans = next.get(i.file) ?? [];
      spans.push({ severity: 'error', message: i.message, startLine: line, startColumn: col, endLine: line, endColumn: col + 1 });
      next.set(i.file, spans);
    }
    if (next.size) this.byScene.set(key, next);
    else this.byScene.delete(key);
    return { set: this.merged([...next.keys()]), clear: [...before.keys()].filter((f) => !this.has(f)) };
  }

  /** Drops every scene of a job (the job was removed). */
  removeJob(jobId: string): TypeDiagnosticsChange {
    const files = new Set<string>();
    for (const [key, m] of [...this.byScene]) {
      if (!key.startsWith(`${jobId}/`)) continue;
      for (const f of m.keys()) files.add(f);
      this.byScene.delete(key);
    }
    return { set: new Map(), clear: [...files].filter((f) => !this.has(f)) };
  }

  private has(file: string): boolean {
    return [...this.byScene.values()].some((m) => m.has(file));
  }

  /** Spans of each file from every scene (a file belongs to one scene, but be safe). */
  private merged(files: string[]): Map<string, Span[]> {
    const out = new Map<string, Span[]>();
    for (const f of files) out.set(f, [...this.byScene.values()].flatMap((m) => m.get(f) ?? []));
    return out;
  }
}

/** Problems of a storyboard.json text, as spans. Empty array when valid. */
export function storyboardSpans(text: string): Span[] {
  const lines = text.split(/\r?\n/);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    const p = jsonErrorPosition(err instanceof Error ? err.message : '', text);
    return [span(lines, p.line, p.column, 'error', `Not valid JSON: ${err instanceof Error ? err.message : String(err)}`)];
  }
  try {
    parseStoryboard(raw);
    return [];
  } catch (err) {
    if (!(err instanceof SchemaError)) throw err;
    const m = /scenes\[(\d+)\]/.exec(err.path);
    const line = m ? sceneLine(lines, Number(m[1])) : 0;
    return [span(lines, line, 0, 'error', err.message)];
  }
}
