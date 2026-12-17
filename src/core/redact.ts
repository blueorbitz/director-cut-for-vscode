// Secret redaction for everything that leaves the machine or lands in a file:
// model prompts, job files, logs, narration, scene code.
// Port of Kiro Crew's safety.redact, extended with more key shapes and literal secrets.

export const REDACTED = '[REDACTED]';

const SECRET_KEY =
  '(?:pass(?:word|wd)?|pwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|token|auth(?:orization)?|credentials?|cookie|session(?:id)?)';

const KEY_RE = new RegExp(SECRET_KEY, 'i');

/** Patterns whose first capture group is kept and the rest replaced. */
const KEEP_PREFIX: RegExp[] = [
  /\b(Authorization\s*[:=]\s*(?:Bearer|Basic|Token)\s+)[^\s,;"']+/gi,
  /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  new RegExp(`(\\b[\\w.-]*${SECRET_KEY}[\\w.-]*["']?\\s*[:=]\\s*["']?)(?!\\[REDACTED\\])[^\\s,;"'&]{4,}`, 'gi')
];

/** Patterns replaced entirely. */
const WHOLE: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g
];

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
  for (const re of KEEP_PREFIX) s = s.replace(re, (_m, prefix: string) => prefix + REDACTED);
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
        out[k] = KEY_RE.test(k) && val !== null && val !== '' && val !== undefined ? REDACTED : walk(val);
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
