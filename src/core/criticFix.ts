// One fix from the Critic, and the check that it is written so that a builder with no vision can act on it
// (scene-polish R5, design 4.2). Pure: no model, no I/O.

export interface Fix {
  /** an element id or visible label, or a region name: "tbl.row2", "Save button", "header" */
  where: string;
  /** what is wrong, at most 200 characters */
  problem: string;
  /** the value now: "18px", "#cccccc on #ffffff", "left 40px" */
  now?: string;
  /** the value wanted: "40px", "#1f2937", "centered, top 120px" */
  target: string;
  /** the component or prop to change, when the critic can tell */
  how?: string;
  /** set by partition(): the fix is not measurable */
  vague?: boolean;
}

/** At most this many fixes go into the Feedback box. */
export const MAX_DRAFT_FIXES = 6;
/** With at least this many measurable fixes, the vague ones are left out of the box. */
export const MIN_MEASURABLE_TO_DROP = 3;

/** Words that are not a place on their own. */
const GENERIC_WHERE = new Set(['everything', 'all', 'layout', 'design', 'ui', 'ux', 'scene', 'page', 'screen', 'overall', 'general', 'it', 'this', 'video']);

/** Words that ask for a change without saying how much. */
const VAGUE = /\b(?:better|nicer|cleaner|modern|more|less|bigger|smaller|larger|improve[ds]?|polish(?:ed)?|appealing|good|great|pretty|professional|sleek|fancy)\b/gi;

const NUMBER = /\d+(?:\.\d+)?\s*(?:px|%|s|ms|pt|em|rem|x|fps)\b|\b\d{2,}\b|\b\d+\.\d+\b/i;
const HEX = /#[0-9a-f]{3,8}\b/i;
const POSITION = /\b(?:top|bottom|left|right|center|centre|middle|top-left|top-right|bottom-left|bottom-right|above|below|beside|next to|full width|hidden|visible)\b/i;
const QUOTED = /["'`\u201c\u2018][^"'`\u201d\u2019]{1,80}["'`\u201d\u2019]/;

/** True when the fix names where and gives a number, a color, a named position or a quoted value to reach. */
export function isMeasurable(f: Fix): boolean {
  const where = f.where.trim().toLowerCase();
  if (where.length === 0 || GENERIC_WHERE.has(where)) return false;
  const target = f.target.trim();
  if (!(NUMBER.test(target) || HEX.test(target) || POSITION.test(target) || QUOTED.test(target))) return false;
  return target.replace(VAGUE, '').replace(/[^A-Za-z0-9#%]/g, '').length >= 2;
}

export interface Partitioned {
  /** every fix, measurable ones first, each with `vague` set */
  all: Fix[];
  /** what goes into the Feedback box: at most 6 */
  draft: Fix[];
  /** how many vague fixes were left out of the box */
  dropped: number;
}

/**
 * Measurable fixes first, in the critic's order. With three or more measurable fixes the vague ones are left out of the box
 * (and stay in `all` for the log). With fewer, they follow the measurable ones so the box is not left empty.
 */
export function partition(fixes: readonly Fix[]): Partitioned {
  const good: Fix[] = [];
  const vague: Fix[] = [];
  for (const f of fixes) (isMeasurable(f) ? good : vague).push(isMeasurable(f) ? { ...f, vague: false } : { ...f, vague: true });
  const all = [...good, ...vague];
  if (good.length >= MIN_MEASURABLE_TO_DROP) return { all, draft: good.slice(0, MAX_DRAFT_FIXES), dropped: vague.length };
  return { all, draft: all.slice(0, MAX_DRAFT_FIXES), dropped: 0 };
}

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const noEndPeriod = (s: string): string => oneLine(s).replace(/[.\s]+$/, '');

/**
 * The text for the Feedback box: one line per fix, at most 6.
 * `- <where>: <problem>. Change <now> to <target>. (<how>)`, or `Set <target>.` when the critic gave no current value.
 */
export function composeDraft(fixes: readonly Fix[]): string {
  return fixes
    .slice(0, MAX_DRAFT_FIXES)
    .map((f) => {
      const change = f.now && oneLine(f.now) ? `Change ${noEndPeriod(f.now)} to ${noEndPeriod(f.target)}.` : `Set ${noEndPeriod(f.target)}.`;
      const how = f.how && oneLine(f.how) ? ` (${noEndPeriod(f.how)})` : '';
      return `- ${noEndPeriod(f.where)}: ${noEndPeriod(f.problem)}. ${change}${how}`;
    })
    .join('\n');
}
