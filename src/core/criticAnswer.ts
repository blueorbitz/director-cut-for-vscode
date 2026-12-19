// Reads the Critic's answer (scene-polish design 3.3). The model should answer with one JSON object and nothing else, but
// a model often adds a sentence or wraps the JSON in a code fence, so the first complete object is taken. Pure.
import type { Fix } from './criticFix';

export interface CriticAnswer {
  /** 0 to 10, or null when the critic did not see the picture */
  score: number | null;
  /** one line, at most 160 characters */
  summary: string;
  /** at most 6, as the critic wrote them. Not yet checked for being measurable. */
  fixes: Fix[];
  /** false when the critic worked from text only */
  seen: boolean;
}

export type CriticParse = { ok: true; answer: CriticAnswer } | { ok: false; error: string };

export const MAX_ANSWER_FIXES = 6;
const FIELD_MAX = 200;
const SUMMARY_MAX = 160;

/** The first complete `{...}` in the text, found by counting braces outside strings. Undefined when there is none. */
export function firstJsonObject(text: string): string | undefined {
  for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i] as string;
      if (inString) {
        if (c === '\\') i++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        const candidate = text.slice(start, i + 1);
        try {
          JSON.parse(candidate);
          return candidate;
        } catch {
          break; // not JSON: try the next opening brace
        }
      }
    }
  }
  return undefined;
}

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function parseFix(v: unknown): Fix | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const where = clean(o.where, FIELD_MAX);
  // `fix` is what an earlier shape called the wanted value.
  const target = clean(o.target ?? o.fix, FIELD_MAX);
  if (!where || !target) return undefined;
  const fix: Fix = { where, problem: clean(o.problem, FIELD_MAX), target };
  const now = clean(o.now, FIELD_MAX);
  const how = clean(o.how, FIELD_MAX);
  if (now) fix.now = now;
  if (how) fix.how = how;
  return fix;
}

/**
 * Parses the answer. A reply with no JSON, no `fixes` list or no usable score and no fixes is an error: the caller counts
 * it as one failed round. Fixes with no place or no target are dropped; more than 6 are cut.
 */
export function parseCriticAnswer(raw: string): CriticParse {
  const json = firstJsonObject(raw);
  if (!json) return { ok: false, error: 'The critic did not answer with JSON.' };
  const o = JSON.parse(json) as Record<string, unknown>;
  if (!Array.isArray(o.fixes)) return { ok: false, error: 'The critic answer has no "fixes" list.' };
  const fixes: Fix[] = [];
  for (const f of o.fixes) {
    const parsed = parseFix(f);
    if (parsed) fixes.push(parsed);
    if (fixes.length >= MAX_ANSWER_FIXES) break;
  }
  const seen = o.seen !== false;
  let score: number | null = null;
  if (typeof o.score === 'number' && Number.isFinite(o.score)) score = Math.min(10, Math.max(0, o.score));
  if (seen && score === null && fixes.length === 0) return { ok: false, error: 'The critic answer has no score and no usable fix.' };
  return { ok: true, answer: { score: seen ? score : null, summary: clean(o.summary, SUMMARY_MAX), fixes, seen } };
}
