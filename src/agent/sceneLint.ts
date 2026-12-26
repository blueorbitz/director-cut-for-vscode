// Rules for the quality of a generated scene (scene-polish design 6.3, 7.4, 8.2). The scan in sceneScan.ts decides whether
// a scene is safe; this decides whether it is any good. Every hit is a short message that tells the model what to do, and
// is returned the same way as a scene check error. No model call, no I/O.
import { stripComments } from './sceneScan';

export interface LintHit {
  rule: string;
  line?: number;
  /** scene.html or scene.js; scene.html when not set */
  file?: string;
  message: string;
}

export interface LintOptions {
  kind: 'record' | 'faux' | 'card' | string;
  /** record scenes: how many events of each action the clip has (click, type, scroll). Missing means unknown, so refs are not checked. */
  events?: Record<string, number>;
}

/** The card layouts of the kit (dc-title-card, dc-stat-card, dc-list-card, dc-quote-card). */
export const CARD_LAYOUTS = ['TitleCard', 'StatCard', 'ListCard', 'QuoteCard'] as const;
/** Smallest body text of a card, px. Same number as MIN_BODY_PX in the kit. */
export const CARD_MIN_FONT = 28;

const lineOf = (text: string, index: number): number => {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
};

/** `CardStage` -> `card-stage`. */
export const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').toLowerCase();

/**
 * The part is used: as a tag in scene.html (`<dc-card-stage`, `<ss-window`), or in scene.js as an htm tag
 * (`<${CardStage}`) or a JSX-like tag (`<CardStage`). Exactly this name, not a longer one such as CardStage for Card.
 */
const usesTag = (code: string, name: string): boolean =>
  new RegExp(`<(?:\\$\\{\\s*)?${name}(?![A-Za-z0-9_$])|<(?:dc|ss)-${kebab(name)}(?![a-z0-9-])`).test(code);

function lintCard(code: string): LintHit[] {
  const hits: LintHit[] = [];
  const plain = /<(?:\$\{\s*)?Card(?![A-Za-z0-9_$])|<dc-card(?![a-z0-9-])/.exec(code);
  if (plain) {
    hits.push({
      rule: 'no-plain-card',
      line: lineOf(code, plain.index),
      message: 'Do not use the plain dc-card. Use one layout inside dc-card-stage: dc-title-card, dc-stat-card, dc-list-card or dc-quote-card.'
    });
  }
  const layout = CARD_LAYOUTS.some((l) => usesTag(code, l));
  if (!layout) {
    hits.push({
      rule: 'need-layout',
      message: `A card scene uses one layout by name: ${CARD_LAYOUTS.map((l) => `dc-${kebab(l)}`).join(', ')}. Pick the closest one and fill its attributes.`
    });
    if (!['Icon', 'Chip', 'Meter', 'Window'].some((n) => usesTag(code, n))) {
      hits.push({
        rule: 'text-only',
        message: 'A card with only text is a slide. A layout already adds an icon, ring or frame: use one instead of placing text yourself.'
      });
    }
  }
  if (!usesTag(code, 'CardStage')) {
    hits.push({ rule: 'need-card-stage', message: 'Wrap the layout in <dc-card-stage brand="$scene.brand">. It draws the surface, the accent and the motion.' });
  }
  // A list card holds three to five items (the layout has room for no more, and fewer is not a list).
  for (const m of code.matchAll(/<dc-list-card\b[^>]*\bitems\s*=\s*'([^']*)'/g)) {
    let n = -1;
    try {
      const v = JSON.parse(m[1] ?? '') as unknown;
      if (Array.isArray(v)) n = v.length;
    } catch {
      n = -1;
    }
    if (n < 0) hits.push({ rule: 'list-card-items', line: lineOf(code, m.index ?? 0), message: `dc-list-card items must be a JSON list in single quotes: items='[{"icon":"check","text":"Fast"}]'.` });
    else if (n < 3 || n > 5) hits.push({ rule: 'list-card-items', line: lineOf(code, m.index ?? 0), message: `dc-list-card has ${n} items and needs 3 to 5. Use a dc-title-card or dc-stat-card for less.` });
  }
  for (const m of code.matchAll(/(?:fontSize\s*[:=]\s*\{?|font-size\s*:)\s*(\d+(?:\.\d+)?)(?![\d.]|\s*(?:rem|em|%|vw|vh))/g)) {
    const px = Number(m[1]);
    if (px < CARD_MIN_FONT) {
      hits.push({
        rule: 'card-small-text',
        line: lineOf(code, m.index ?? 0),
        message: `Text of ${px}px is too small for a card: use ${CARD_MIN_FONT}px or more, or drop the text.`
      });
    }
  }
  return hits;
}

/** Words that mark text a model made up lazily. Matches the deny list the sample data tests use. */
const PLACEHOLDER = /lorem|ipsum|\bfoo\b|\bbar\b|\bbaz\b|john doe|jane doe|\bitem \d|sample text|asdf/i;

/** String literals and JSX text of the code: what the viewer can read. */
function visibleTexts(code: string): Array<{ text: string; index: number }> {
  const out: Array<{ text: string; index: number }> = [];
  for (const m of code.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) out.push({ text: m[2] ?? '', index: m.index ?? 0 });
  for (const m of code.matchAll(/>\s*([^<>{}\n][^<>{}\n]*?)\s*</g)) out.push({ text: m[1] ?? '', index: m.index ?? 0 });
  return out;
}

/** The families of live detail (kit/live) and the names that show one is used. */
export const LIVE_FAMILIES: Array<{ name: string; uses: string[] }> = [
  { name: 'typing (useTyped and TextCaret)', uses: ['useTyped', 'TextCaret'] },
  { name: 'loading (Skeleton and useLoaded)', uses: ['Skeleton', 'useLoaded'] },
  { name: 'rows entering (Stagger)', uses: ['Stagger'] },
  { name: 'press or hover (usePress, useHover)', uses: ['usePress', 'useHover'] },
  { name: 'a toast (ToastIn)', uses: ['ToastIn'] }
];
export const MIN_LIVE_FAMILIES = 3;
export const MIN_STATE_CHANGES = 3;

/** True when the name is used as a tag or called as a function, so a name that is only listed does not count. */
const usesWord = (code: string, name: string): boolean => usesTag(code, name) || new RegExp(`(?<![A-Za-z0-9_$.])${name}\\s*\\(`).test(code);

/** Things that change over time: each hook, each live component, each interpolate, each comparison of the time with a number. */
function countStateChanges(code: string): number {
  const patterns = [
    /\binterpolate\s*\(/g,
    /\buseTyped\s*\(/g,
    /\buseLoaded\s*\(/g,
    /\busePress\s*\(/g,
    /\buseHover\s*\(/g,
    /<(?:\$\{\s*)?Stagger(?![A-Za-z0-9_$])|<dc-stagger(?![a-z0-9-])/g,
    /<(?:\$\{\s*)?ToastIn(?![A-Za-z0-9_$])|<dc-toast-in(?![a-z0-9-])/g,
    /\b(?:frame|t|seconds|time)\s*(?:>=|<=|>|<)\s*\d/g,
    /\b\d+(?:\.\d+)?\s*(?:<=|>=|<|>)\s*(?:frame|t|seconds|time)\b/g
  ];
  return patterns.reduce((n, re) => n + (code.match(re)?.length ?? 0), 0);
}

function lintFaux(code: string): LintHit[] {
  const hits: LintHit[] = [];
  for (const v of visibleTexts(code)) {
    if (PLACEHOLDER.test(v.text)) {
      hits.push({
        rule: 'placeholder-data',
        line: lineOf(code, v.index),
        message: `"${v.text.trim().slice(0, 40)}" reads as placeholder text. Use real product names and DC.kit.sampleRows(kind, n) (kinds: packages, repos, projects, tickets, invoices, deployments, users, events).`
      });
      break;
    }
  }
  const used = LIVE_FAMILIES.filter((f) => f.uses.some((u) => usesWord(code, u)));
  if (used.length < MIN_LIVE_FAMILIES) {
    const missing = LIVE_FAMILIES.filter((f) => !used.includes(f)).map((f) => f.name);
    hits.push({
      rule: 'live-details',
      message: `A staged screen needs at least ${MIN_LIVE_FAMILIES} live details from DC.kit and uses ${used.length}. Add some of: ${missing.join('; ')}.`
    });
  }
  const changes = countStateChanges(code);
  if (changes < MIN_STATE_CHANGES) {
    hits.push({
      rule: 'few-states',
      message: `Only ${changes} thing${changes === 1 ? '' : 's'} change over time and a scene needs at least ${MIN_STATE_CHANGES}. Examples: rows appear after a loading phase, a field fills, a status changes, a toast shows.`
    });
  }
  return hits;
}

function lintRecord(code: string, opts: LintOptions): LintHit[] {
  const hits: LintHit[] = [];
  if (!usesTag(code, 'Camera') && !usesTag(code, 'AutoCamera')) {
    hits.push({
      rule: 'need-camera',
      message: 'A recorded scene needs camera moves. Wrap the clip in <dc-auto-camera> (it plans the moves from the clip events) or <dc-camera moves=\'[...]\'>.'
    });
  }
  if (!['Callout', 'StepBadge', 'Highlight'].some((n) => usesTag(code, n))) {
    hits.push({ rule: 'need-annotation', message: 'Add one to three short overlays inside the clip: <dc-callout>, <dc-step-badge n="1" at="click:1" events="$scene.events"> or <dc-highlight>.' });
  }
  // dc-recorded-clip takes the mask regions from the scene by itself; an empty list written by hand removes them.
  if (/<dc-recorded-clip[^>]*\bmask-regions\s*=\s*['"]\s*\[\s*\]/.test(code) || (/<\$\{\s*RecordedClip/.test(code) && !/<\$\{\s*RecordedClip[^>]*\bmaskRegions\s*=/.test(code))) {
    hits.push({ rule: 'mask-removed', message: 'Keep the mask regions of the clip: use <dc-recorded-clip> without mask-regions (or pass maskRegions=${scene.maskRegions}). They hide password and token fields.' });
  }
  if (opts.events) {
    const known = opts.events;
    for (const m of code.matchAll(/["'`](click|type|scroll):(\d+)["'`]/g)) {
      const action = m[1] as string;
      const n = Number(m[2]);
      const have = known[action] ?? 0;
      if (n < 1 || n > have) {
        hits.push({
          rule: 'bad-event-ref',
          line: lineOf(code, m.index ?? 0),
          message: `"${action}:${n}" is not in the clip: it has ${have} ${action} event${have === 1 ? '' : 's'}. Use a number from 1 to ${Math.max(have, 1)}${have === 0 ? ', or aim at a point [x, y] instead' : ''}.`
        });
      }
    }
  }
  return hits;
}

/**
 * Lint one scene: `html` is scene.html, `js` scene.js (or empty). Comments are blanked first, so a rule never fires
 * on text inside a comment. Returns the hits in order of position, each with the file its line is in; an empty list
 * means the scene passes.
 */
export function lintScene(html: string, opts: LintOptions, js = ''): LintHit[] {
  const markup = html.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  const htmlLines = markup.split('\n').length;
  const clean = js ? `${markup}\n${stripComments(js, false)}` : markup;
  const hits = opts.kind === 'card' ? lintCard(clean) : opts.kind === 'record' ? lintRecord(clean, opts) : opts.kind === 'faux' ? lintFaux(clean) : [];
  return hits.map((h) => (h.line && h.line > htmlLines ? { ...h, file: 'scene.js', line: h.line - htmlLines } : h));
}

/** One text for the tool result: each hit on a line, with the rule name. */
export function describeLint(hits: LintHit[]): string {
  return hits.map((h) => `- [${h.rule}]${h.line ? ` ${h.file ?? 'scene.html'} line ${h.line}` : ''}: ${h.message}`).join('\n');
}
