// Rules for the quality of a generated scene (scene-polish design 6.3, 7.4, 8.2). The scan in sceneScan.ts decides whether
// a scene is safe; this decides whether it is any good. Every hit is a short message that tells the model what to do, and
// is returned the same way as a type error. No model call, no I/O.
import { stripComments } from './sceneScan';

export interface LintHit {
  rule: string;
  line?: number;
  message: string;
}

export interface LintOptions {
  kind: 'record' | 'faux' | 'card' | string;
  /** record scenes: how many events of each action the clip has (click, type, scroll). Missing means unknown, so refs are not checked. */
  events?: Record<string, number>;
}

/** The card layouts of @dc/kit. */
export const CARD_LAYOUTS = ['TitleCard', 'StatCard', 'ListCard', 'QuoteCard'] as const;
/** Smallest body text of a card, px. Same number as MIN_BODY_PX in the kit. */
export const CARD_MIN_FONT = 28;

const lineOf = (text: string, index: number): number => {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
};

/** A JSX tag `<Name` that is exactly this name, not a longer one such as CardStage. */
const usesTag = (code: string, name: string): boolean => new RegExp(`<${name}(?![A-Za-z0-9_$])`).test(code);

function lintCard(code: string): LintHit[] {
  const hits: LintHit[] = [];
  const plain = /<Card(?![A-Za-z0-9_$])/.exec(code);
  if (plain) {
    hits.push({
      rule: 'no-plain-card',
      line: lineOf(code, plain.index),
      message: 'Do not use the plain Card. Use one layout from @dc/kit inside CardStage: TitleCard, StatCard, ListCard or QuoteCard.'
    });
  }
  const layout = CARD_LAYOUTS.some((l) => usesTag(code, l));
  if (!layout) {
    hits.push({
      rule: 'need-layout',
      message: `A card scene uses one layout by name: ${CARD_LAYOUTS.join(', ')}. Pick the closest one and fill its props.`
    });
    if (!['Icon', 'Chip', 'Meter', 'Window'].some((n) => usesTag(code, n))) {
      hits.push({
        rule: 'text-only',
        message: 'A card with only text is a slide. A layout already adds an icon, ring or frame: use one instead of placing text yourself.'
      });
    }
  }
  if (!usesTag(code, 'CardStage')) {
    hits.push({ rule: 'need-card-stage', message: 'Wrap the layout in <CardStage brand={props.brand}>. It draws the surface, the accent and the motion.' });
  }
  for (const m of code.matchAll(/fontSize\s*[:=]\s*\{?\s*(\d+(?:\.\d+)?)(?![\d.]|\s*(?:rem|em|%|vw|vh))/g)) {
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

function lintRecord(code: string, opts: LintOptions): LintHit[] {
  const hits: LintHit[] = [];
  if (!usesTag(code, 'Camera') && !usesTag(code, 'AutoCamera')) {
    hits.push({
      rule: 'need-camera',
      message: 'A recorded scene needs camera moves. Wrap the clip in <AutoCamera events={props.events}> (it plans the moves) or <Camera moves={[...]}>.'
    });
  }
  if (!['Callout', 'StepBadge', 'Highlight'].some((n) => usesTag(code, n))) {
    hits.push({ rule: 'need-annotation', message: 'Add one to three short overlays inside the clip: <Callout>, <StepBadge n={1} at="click:1" events={props.events} /> or <Highlight>.' });
  }
  if (usesTag(code, 'RecordedClip') && !/<RecordedClip[^>]*\bmaskRegions\s*=/.test(code)) {
    hits.push({ rule: 'mask-removed', message: 'Pass maskRegions={props.maskRegions} to <RecordedClip>. It hides password and token fields and must not be removed.' });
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
 * Lint one scene. `code` is the whole Scene.tsx. Comments are blanked first, so a rule never fires on text inside a
 * comment. Returns the hits in order of position; an empty list means the scene passes.
 */
export function lintScene(code: string, opts: LintOptions): LintHit[] {
  const clean = stripComments(code, false);
  if (opts.kind === 'card') return lintCard(clean);
  if (opts.kind === 'record') return lintRecord(clean, opts);
  return [];
}

/** One text for the tool result: each hit on a line, with the rule name. */
export function describeLint(hits: LintHit[]): string {
  return hits.map((h) => `- [${h.rule}]${h.line ? ` line ${h.line}` : ''}: ${h.message}`).join('\n');
}
