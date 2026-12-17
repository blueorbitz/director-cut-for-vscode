// Scan of generated Scene.tsx (design 11, R20.1). A scene runs in a bundler child process, but it must
// still carry no secret and make no network call. A hit fails the scene.
import { containsSecret } from '../core/redact';

export const MAX_SCENE_BYTES = 200_000;
/** Modules a scene may import. */
export const ALLOWED_IMPORTS: readonly string[] = ['react', 'remotion', '@dc/kit', '@dc/stageshow'];

// A secret being assigned to a name that says it is one.
const SECRET_LINE =
  /(pass(?:word|wd)?|pwd|secret|api[_-]?key|access[_-]?key|token|authorization|cookie)[\w.-]*['"]?\s*[:=]\s*(?:'[^']{6,}'|"[^"]{6,}"|`[^`]{6,}`)/i;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/;

const NETWORK: Array<[RegExp, string]> = [
  [/\bfetch\s*\(/, 'fetch('],
  [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
  [/\bWebSocket\b/, 'WebSocket'],
  [/\bEventSource\b/, 'EventSource'],
  [/\bsendBeacon\b/, 'sendBeacon'],
  [/\bimport\s*\(/, 'import('],
  [/\brequire\s*\(/, 'require('],
  [/\beval\s*\(/, 'eval('],
  [/\bnew\s+Function\b/, 'new Function'],
  [/\bprocess\s*\./, 'process.'],
  [/\bchild_process\b/, 'child_process']
];

export interface SceneScan {
  /** 1-based line numbers that look like they hold a secret. The secret itself is never returned. */
  secretLines: number[];
  /** What was found, as short readable names with the line number. */
  networkHits: string[];
  badImports: string[];
  ok: boolean;
}

function stripComments(code: string): string {
  // Keep line breaks so line numbers stay right. Good enough for a scan; strings are left alone.
  return code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:])\/\/[^\n]*/g, (_m, p: string) => p);
}

export function scanSceneCode(code: string, literals: Iterable<string> = []): SceneScan {
  const lits = [...literals];
  const secretLines: number[] = [];
  const networkHits: string[] = [];
  const badImports: string[] = [];
  const lines = stripComments(code).split(/\r?\n/);
  lines.forEach((line, i) => {
    const n = i + 1;
    if (SECRET_LINE.test(line) || BEARER.test(line) || containsSecret(line, lits)) secretLines.push(n);
    for (const [re, name] of NETWORK) if (re.test(line)) networkHits.push(`${name} on line ${n}`);
    const imp = /^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/.exec(line);
    if (imp?.[1] && !ALLOWED_IMPORTS.includes(imp[1])) badImports.push(`${imp[1]} on line ${n}`);
    const exp = /^\s*export\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/.exec(line);
    if (exp?.[1] && !ALLOWED_IMPORTS.includes(exp[1])) badImports.push(`${exp[1]} on line ${n}`);
  });
  return { secretLines, networkHits, badImports, ok: secretLines.length === 0 && networkHits.length === 0 && badImports.length === 0 };
}

/** A readable reason, with no secret text in it. */
export function describeScan(scan: SceneScan): string {
  const parts: string[] = [];
  if (scan.secretLines.length) parts.push(`lines ${scan.secretLines.slice(0, 8).join(', ')} look like they hold a secret`);
  if (scan.networkHits.length) parts.push(`network or process use is not allowed (${scan.networkHits.slice(0, 5).join('; ')})`);
  if (scan.badImports.length) parts.push(`imports outside ${ALLOWED_IMPORTS.join(', ')} are not allowed (${scan.badImports.slice(0, 5).join('; ')})`);
  return parts.join('. ');
}
