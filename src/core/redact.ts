// Secret redaction for everything that leaves the machine or lands in a file:
// model prompts, job files, logs, narration, scene code.
// Port of Kiro Crew's safety.redact, extended with more key shapes and literal secrets.

export const REDACTED = '[REDACTED]';

/** Words that say a value is a secret wherever they sit in a key name. */
const STRONG_WORDS = new Set(['password', 'passwd', 'pwd', 'passphrase', 'secret', 'secrets', 'apikey', 'credential', 'credentials']);
/** Words that say so only when they end the key, or are followed only by key / id / value. */
const WEAK_WORDS = new Set(['token', 'auth', 'authorization', 'cookie', 'session', 'sessionid', 'bearer']);
const TRAILING_OK = new Set(['key', 'id', 'value', 'string', 'header']);

function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** True when a property or variable name looks like it holds a secret. Word based: `author` and `tokens` are not secrets. */
export function isSecretKey(key: string): boolean {
  const raw = keyWords(key);
  // "api key", "access key", "private key", "session id" -> one word each.
  const words: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const w = raw[i] as string;
    const next = raw[i + 1];
    if (next === 'key' && (w === 'api' || w === 'access' || w === 'private' || w === 'secret' || w === 'signing' || w === 'encryption')) {
      words.push(w === 'api' ? 'apikey' : 'secret');
      i++;
    } else if (w === 'session' && next === 'id') {
      words.push('sessionid');
      i++;
    } else words.push(w);
  }
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    if (STRONG_WORDS.has(w)) return true;
    if (WEAK_WORDS.has(w) && words.slice(i + 1).every((x) => TRAILING_OK.has(x))) return true;
  }
  return false;
}

/** Authorization header values and bare bearer tokens. */
const KEEP_PREFIX: RegExp[] = [
  /\b(Authorization["']?\s*[:=]\s*["']?(?:Bearer|Basic|Token|Digest)\s+)[^\s,;"']+/gi,
  /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  // Whole cookie header line, unquoted.
  /\b((?:Set-)?Cookie[ \t]*[:=][ \t]*)(?![ \t]|\[REDACTED\])[^\r\n"]+/gi
];

/** `scheme://user:password@host`. */
const URL_CREDS = /(\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@"']+:)[^@\s/"']+(?=@)/gi;

/** `key = value`, `"key": "value with spaces"`, `key: 'value'`. */
const KEY_VALUE = /(["']?)([A-Za-z_][\w.-]*)(["']?)(\s*[:=]\s*)("(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'|[^\s,;"'&]+)/g;

/** Patterns replaced entirely. */
const WHOLE: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\b[sr]k_(?:live_|test_)?[A-Za-z0-9]{16,}\b/g,
  /\bxapp-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g
];

function maskKeyValue(m: string, q1: string, key: string, q2: string, sep: string, value: string): string {
  if (!isSecretKey(key)) return m;
  if (value === REDACTED || value === `"${REDACTED}"` || value === `'${REDACTED}'`) return m;
  const quote = value[0];
  if (quote === '"' || quote === "'") {
    if (value.length < 2 || value.slice(1, -1) === '') return m;
    return `${q1}${key}${q2}${sep}${quote}${REDACTED}${quote}`;
  }
  if (/^(true|false|null|undefined|bearer|basic|token|digest)$/i.test(value)) return m;
  return `${q1}${key}${q2}${sep}${REDACTED}`;
}
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Redacts secrets in `text`. `literals` are exact secret values to mask wherever they appear. */
export function redact(text: unknown, literals: Iterable<string> = []): string {
  let s = typeof text === 'string' ? text : String(text);
  for (const lit of literals) {
    if (lit.length >= 6) s = s.replace(new RegExp(escapeRe(lit), 'g'), REDACTED);
  }
  for (const re of WHOLE) s = s.replace(re, REDACTED);
  s = s.replace(URL_CREDS, (_m, prefix: string) => prefix + REDACTED);
  for (const re of KEEP_PREFIX) s = s.replace(re, (_m, prefix: string) => prefix + REDACTED);
  s = s.replace(KEY_VALUE, maskKeyValue);
  return s;
}

/** Deep copy with secret-looking keys masked and every string redacted. */
export function redactDeep<T>(value: T, literals: Iterable<string> = []): T {
  const lits = [...literals];
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return redact(v, lits);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        out[k] = isSecretKey(k) && val !== null && val !== '' && val !== undefined ? REDACTED : walk(val);
      }
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

/** True when `text` contains something redact() would change. */
export function containsSecret(text: string, literals: Iterable<string> = []): boolean {
  return redact(text, literals) !== text;
}

/** Values from a .env file worth masking everywhere. Skips short, boolean and numeric values. */
export function harvestEnvSecrets(envText: string): string[] {
  const out: string[] = [];
  for (const raw of envText.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = (m[1] ?? '').trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '').trim();
    const cred = /^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:([^@\s/]+)@/i.exec(v);
    if (cred?.[1] && cred[1].length >= 6) out.push(cred[1]);
    if (v.length < 6) continue;
    if (/^(true|false|null|undefined)$/i.test(v) || /^\d+(\.\d+)?$/.test(v)) continue;
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(v)) continue;
    out.push(v);
  }
  return out;
}

/** Holds literal secrets (env values, API keys) and applies them on every call. */
export class Redactor {
  private readonly literals = new Set<string>();

  addLiterals(values: Iterable<string>): void {
    for (const v of values) if (v.length >= 6) this.literals.add(v);
  }

  redact(text: unknown): string {
    return redact(text, this.literals);
  }

  redactDeep<T>(value: T): T {
    return redactDeep(value, this.literals);
  }

  contains(text: string): boolean {
    return containsSecret(text, this.literals);
  }
}



