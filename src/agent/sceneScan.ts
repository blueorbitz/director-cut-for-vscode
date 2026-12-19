// Scan of generated Scene.tsx (design 11, R20.1). A scene runs in a bundler child process, but it must
// still carry no secret and make no network call. A hit fails the scene.
import { containsSecret } from '../core/redact';

export const MAX_SCENE_BYTES = 200_000;
/** Modules a scene may import. */
export const ALLOWED_IMPORTS: readonly string[] = ['react', 'remotion', '@dc/kit', '@dc/stageshow'];
/** Hosts a string literal may name (XML namespaces, not network targets). */
const ALLOWED_URL_HOSTS = new Set(['www.w3.org']);

// A secret being assigned to a name that says it is one. `\s` spans lines, so a value on the next line is caught.
const SECRET_ASSIGN =
  /(pass(?:word|wd)?|pwd|secret|api[_-]?key|access[_-]?key|token|authorization|cookie)[\w.-]*['"]?\s*[:=]\s*(?:'[^']{6,}'|"[^"]{6,}"|`[^`]{6,}`)/gi;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/;

const NETWORK: Array<[RegExp, string]> = [
  [/\bfetch\s*\(|\.\s*fetch\b|\[\s*['"`]fetch/, 'fetch('],
  [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
  [/\bWebSocket\b/, 'WebSocket'],
  [/\bEventSource\b/, 'EventSource'],
  [/\bsendBeacon\b/, 'sendBeacon'],
  [/\bimport\s*\(/, 'import('],
  [/\brequire\s*\(/, 'require('],
  [/\beval\s*\(|\.\s*eval\b/, 'eval('],
  [/\bnew\s+Function\b/, 'new Function'],
  [/\bFunction\s*\(/, 'Function('],
  [/\bprocess\s*[.[]/, 'process.'],
  [/\bchild_process\b/, 'child_process'],
  [/\bnew\s+Image\b/, 'new Image'],
  [/\bnew\s+(?:Audio|Worker|SharedWorker)\b/, 'new Audio/Worker'],
  [/\bglobalThis\b/, 'globalThis'],
  [/\bReflect\b/, 'Reflect'],
  [/\b(?:window|self|top|parent|frames|document)\s*(?:\[|\.\s*(?:fetch|open|location|cookie))/, 'window access by name'],
  [/\b(?:location|document)\s*\.\s*(?:href|assign|replace|cookie)\b/, 'location or cookie access'],
  [/\bnavigator\b/, 'navigator'],
  [/\bindexedDB\b|\blocalStorage\b|\bsessionStorage\b/, 'browser storage'],
  [/<\s*(?:img|audio|video|source|iframe|script|link|embed|object)\b[^>]*\b(?:src|href|data)\s*=\s*[{'"`]?\s*(?:https?:)?\/\//i, 'remote media or frame']
];

export interface SceneScan {
  /** 1-based line numbers that look like they hold a secret. The secret itself is never returned. */
  secretLines: number[];
  /** What was found, as short readable names with the line number. */
  networkHits: string[];
  badImports: string[];
  ok: boolean;
}

const blank = (s: string): string => s.replace(/[^\n]/g, ' ');

/** A comment body that could really be JSX text or code. Such a "comment" is scanned as code. */
const LOOKS_LIKE_CODE = /<\/|\/>|[{}]|=>/;

const REGEX_PREV = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);
const REGEX_KEYWORDS = new Set(['return', 'typeof', 'case', 'delete', 'void', 'throw', 'in', 'of', 'yield', 'await']);

/**
 * Blanks real comments and keeps everything else, including every string literal. Strings, template
 * literals and regex literals are skipped as a unit, so `"//"` or `/\/\//` hides nothing. A comment whose
 * body looks like markup or code is kept and scanned as code: this errs toward a false positive. The lint passes
 * `keepCodeLike = false` to blank every comment, because a commented-out tag is not part of the scene.
 */
export function stripComments(code: string, keepCodeLike = true): string {
  let out = '';
  let i = 0;
  let prev = ''; // last significant token: a punctuation char, or a word
  const n = code.length;
  while (i < n) {
    const c = code[i] as string;
    const d = code[i + 1];
    if (c === '/' && d === '/') {
      let end = code.indexOf('\n', i);
      if (end < 0) end = n;
      const body = code.slice(i, end);
      out += keepCodeLike && LOOKS_LIKE_CODE.test(body) ? body : blank(body);
      i = end;
      continue;
    }
    if (c === '/' && d === '*') {
      let end = code.indexOf('*/', i + 2);
      end = end < 0 ? n : end + 2;
      const body = code.slice(i, end);
      out += keepCodeLike && LOOKS_LIKE_CODE.test(body) ? body : blank(body);
      i = end;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && code[j] !== c && code[j] !== '\n') j += code[j] === '\\' ? 2 : 1;
      j = Math.min(n, j + 1);
      out += code.slice(i, j);
      i = j;
      prev = 'str';
      continue;
    }
    if (c === '`') {
      let j = i + 1;
      while (j < n && code[j] !== '`') j += code[j] === '\\' ? 2 : 1;
      j = Math.min(n, j + 1);
      out += code.slice(i, j);
      i = j;
      prev = 'str';
      continue;
    }
    if (c === '/' && (REGEX_PREV.has(prev) || REGEX_KEYWORDS.has(prev))) {
      let j = i + 1;
      let inClass = false;
      while (j < n && code[j] !== '\n') {
        const ch = code[j] as string;
        if (ch === '\\') j += 2;
        else if (ch === '[') {
          inClass = true;
          j++;
        } else if (ch === ']') {
          inClass = false;
          j++;
        } else if (ch === '/' && !inClass) break;
        else j++;
      }
      j = Math.min(n, j + 1);
      out += code.slice(i, j);
      i = j;
      prev = 'regex';
      continue;
    }
    if (/\s/.test(c)) {
      out += c;
      i++;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w$]/.test(code[j] as string)) j++;
      prev = code.slice(i, j);
      out += prev;
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) prev = 'num';
    else prev = c;
    out += c;
    i++;
  }
  return out;
}

function lineOf(text: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function urlHits(line: string): boolean {
  const re = /(?:https?:)?\/\/([A-Za-z0-9.-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    // `//` inside a comment-free line that is not preceded by a URL scheme is a regex or a division: only look at schemes.
    const start = m.index;
    const hasScheme = line.slice(start, start + 5).toLowerCase().startsWith('http');
    if (!hasScheme) continue;
    if (!ALLOWED_URL_HOSTS.has((m[1] as string).toLowerCase())) return true;
  }
  return false;
}

export function scanSceneCode(code: string, literals: Iterable<string> = []): SceneScan {
  const lits = [...literals];
  const secretSet = new Set<number>();
  const networkHits: string[] = [];
  const badImports: string[] = [];
  const stripped = stripComments(code);
  for (const m of stripped.matchAll(SECRET_ASSIGN)) secretSet.add(lineOf(stripped, m.index ?? 0));
  const lines = stripped.split(/\r?\n/);
  lines.forEach((line, i) => {
    const n = i + 1;
    if (BEARER.test(line) || containsSecret(line, lits)) secretSet.add(n);
    for (const [re, name] of NETWORK) if (re.test(line)) networkHits.push(`${name} on line ${n}`);
    if (urlHits(line)) networkHits.push(`remote URL on line ${n}`);
    const imp = /^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/.exec(line);
    if (imp?.[1] && !ALLOWED_IMPORTS.includes(imp[1])) badImports.push(`${imp[1]} on line ${n}`);
    const exp = /^\s*export\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/.exec(line);
    if (exp?.[1] && !ALLOWED_IMPORTS.includes(exp[1])) badImports.push(`${exp[1]} on line ${n}`);
  });
  const secretLines = [...secretSet].sort((a, b) => a - b);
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
