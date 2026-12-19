// L1: free checks on the rendered frames of a scene (scene-polish R6, design 6.3). The input is numbers measured from the
// PNG files and the probe of the page, so this module is pure and has no model call.
import type { FrameProbe } from '../../core/ports';

export interface Finding {
  rule: string;
  /** what it is about: a text, a region or "frame" */
  where: string;
  problem: string;
  fix: string;
}

export interface FrameFacts {
  frame: number;
  /** share of the frame that is empty (core/pngStats emptyShare) */
  emptyShare?: number;
  probe?: FrameProbe;
}

export interface L1Input {
  kind: string;
  frames: FrameFacts[];
  /** meanDiff between each frame and the next, so frames.length - 1 numbers */
  diffs: number[];
  width: number;
  height: number;
}

export const SAFE_MARGIN = 96;
export const TOP_MARGIN = 64;
export const MIN_BODY_PX = 22;
export const MIN_CARD_PX = 28;
export const MIN_STATE_CHANGES = 3;
export const WINDOW_SHARE_MIN = 0.8;
export const WINDOW_SHARE_MAX = 0.92;
export const MAX_FINDINGS = 8;
/** A text of this many characters or more is body text. Short labels (a badge, a button) are the kit's own and not flagged. */
export const BODY_TEXT_CHARS = 12;

const LIVE_NAMES: Record<string, string> = {
  caret: 'typing (useTyped and TextCaret)',
  skeleton: 'a loading phase (Skeleton and useLoaded)',
  stagger: 'rows entering (Stagger)',
  toast: 'a toast (ToastIn)'
};

function signature(p: FrameProbe | undefined): string {
  if (!p) return '';
  const texts = p.texts.map((t) => t.t).sort().join('|');
  return `${texts}#${Object.entries(p.marks).filter(([, n]) => n > 0).map(([k]) => k).sort().join(',')}`;
}

/** The checks, in order of how much they matter. At most 8 findings, at most one per rule. */
export function l1(input: L1Input): Finding[] {
  const out: Finding[] = [];
  const { kind, frames, width, height } = input;
  const probes = frames.map((f) => f.probe).filter((p): p is FrameProbe => !!p);
  const add = (f: Finding): void => {
    if (!out.some((o) => o.rule === f.rule)) out.push(f);
  };

  const mid = frames[Math.floor(frames.length / 2)];
  if (mid?.emptyShare !== undefined && mid.emptyShare > 0.55) {
    add({
      rule: 'blank-stage',
      where: 'frame',
      problem: `${Math.round(mid.emptyShare * 100)}% of the frame is empty at frame ${mid.frame}.`,
      fix: 'Fill most of the frame with the app window, scaled up, or with the layout of the card.'
    });
  }

  const minPx = kind === 'card' ? MIN_CARD_PX : MIN_BODY_PX;
  for (const p of probes) {
    const small = p.texts.filter((t) => t.t.length >= BODY_TEXT_CHARS && t.fs < minPx).sort((a, b) => a.fs - b.fs)[0];
    if (small) {
      add({
        rule: 'text-small',
        where: `"${small.t.slice(0, 40)}"`,
        problem: `Body text is ${small.fs}px.`,
        fix: `Make it at least ${minPx}px after scaling. Scale the whole app up, do not shrink the text.`
      });
      break;
    }
  }

  for (const p of probes) {
    const clipped = p.texts.find((t) => t.x < 0 || t.y < 0 || t.x + t.w > width || t.y + t.h > height);
    if (clipped) {
      add({ rule: 'text-clipped', where: `"${clipped.t.slice(0, 40)}"`, problem: 'The text runs outside the frame.', fix: 'Move it inside the frame or shorten it.' });
      break;
    }
  }
  for (const p of probes) {
    const out1 = p.texts.find((t) => t.x < SAFE_MARGIN || t.x + t.w > width - SAFE_MARGIN || t.y < TOP_MARGIN || t.y + t.h > height - SAFE_MARGIN);
    if (out1) {
      add({
        rule: 'text-outside-margin',
        where: `"${out1.t.slice(0, 40)}"`,
        problem: `The text is at x ${out1.x}, y ${out1.y}, inside the ${SAFE_MARGIN}px margin of the frame.`,
        fix: `Keep text ${SAFE_MARGIN}px from the left, right and bottom edge and ${TOP_MARGIN}px from the top.`
      });
      break;
    }
  }

  if (kind === 'faux' || kind === 'record') {
    if (frames.length >= 2 && input.diffs.length > 0 && input.diffs.every((d) => d < 0.005)) {
      add({ rule: 'no-motion', where: 'frame', problem: 'The frames look the same: nothing moves.', fix: 'Add a change over time: a field fills, rows load, a status flips, the camera moves.' });
    }
  }

  if (kind === 'faux') {
    if (frames.length >= 4) {
      const sigs = probes.length === frames.length ? frames.map((f) => signature(f.probe)) : undefined;
      let changes = input.diffs.filter((d) => d > 0.005).length; // no probe: count frames that differ in pixels
      if (sigs) {
        changes = 0;
        for (let i = 1; i < sigs.length; i++) if (sigs[i] !== sigs[i - 1]) changes++;
      }
      if (changes < MIN_STATE_CHANGES) {
        const seen = new Set<string>();
        for (const p of probes) for (const [k, n] of Object.entries(p.marks)) if (n > 0) seen.add(k);
        const missing = Object.keys(LIVE_NAMES).filter((k) => !seen.has(k)).map((k) => LIVE_NAMES[k] as string);
        add({
          rule: 'few-changes',
          where: 'scene',
          problem: `Only ${changes} change${changes === 1 ? '' : 's'} between ${frames.length} sampled frames, and a scene needs at least ${MIN_STATE_CHANGES}.`,
          fix: `Add live details that were not seen: ${missing.length ? missing.join('; ') : 'a status change or a filter'}.`
        });
      }
    }
    if (probes.length > 0 && !probes.some((p) => p.cursor)) {
      add({ rule: 'no-cursor', where: 'scene', problem: 'There is no cursor on screen in any sampled frame.', fix: 'Add <FauxCursor path={...}> that moves to the control and clicks it.' });
    }
    const win = probes.find((p) => p.window)?.window;
    if (win) {
      const share = win.w / width;
      if (share < WINDOW_SHARE_MIN || share > WINDOW_SHARE_MAX) {
        add({
          rule: 'window-size',
          where: 'the app window',
          problem: `The window is ${win.w}px wide, ${Math.round(share * 100)}% of the frame.`,
          fix: `Scale the app so the window fills 80 to 90% of the frame width (${Math.round(width * 0.86)}px).`
        });
      }
    }
  }
  return out.slice(0, MAX_FINDINGS);
}
