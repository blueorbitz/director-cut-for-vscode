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
