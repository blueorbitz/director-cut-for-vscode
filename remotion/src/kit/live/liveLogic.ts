// The maths of the live details of a staged screen: typing, caret, loading, staggered rows, press and hover, toast.
// No imports, so the host unit tests can load this file as it is. Time is in seconds unless a name says frame.

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const easeOut = (p: number): number => 1 - Math.pow(1 - clamp01(p), 3);

/** How many characters of a `length` text are typed at time `t`, typing from `startSec` at `cps` characters a second. */
export function typedLength(t: number, startSec: number, cps: number, length: number): number {
  if (t <= startSec || cps <= 0) return 0;
  return Math.min(length, Math.floor((t - startSec) * cps));
}

/** The text typed so far. */
export function typedText(text: string, t: number, startSec: number, cps = 16): string {
  return text.slice(0, typedLength(t, startSec, cps, text.length));
}

export const CARET_PERIOD_SECONDS = 1;

/** A caret that is on for the first half of every second. While text is being typed (before `typingUntil`) it stays on. */
export function caretOn(t: number, typingUntil = -1): boolean {
  if (t < typingUntil) return true;
  return t % CARET_PERIOD_SECONDS < CARET_PERIOD_SECONDS / 2;
}

/** The time at which typing a text of `length` characters ends. */
export function typingEnd(startSec: number, cps: number, length: number): number {
  return startSec + (cps > 0 ? length / cps : 0);
}

export interface LoadedState {
  /** true while the skeleton shows */
  loading: boolean;
  /** 0 to 1 over `dur` seconds once the data is there, for a fade or rise in */
  progress: number;
}

/** A loading phase: skeleton until `atSec`, then the data eases in over `dur` seconds (default 0.5). */
export function loadedState(t: number, atSec: number, dur = 0.5): LoadedState {
  return { loading: t < atSec, progress: easeOut((t - atSec) / Math.max(1e-6, dur)) };
}

export const STAGGER_GAP_SECONDS = 0.06;
export const STAGGER_RISE_PX = 12;

/** 0 to 1 for the item `index` of a staggered group that starts at `startSec`. */
export function staggerProgress(index: number, t: number, startSec: number, gap = STAGGER_GAP_SECONDS): number {
  return easeOut((t - startSec - index * gap) / 0.3);
}

export const PRESS_FRAMES = 6;

/** 0 before a click, up to 1 over 6 frames, back to 0 over 6 frames. A longer `frames` is a slower press, as a hover is. */
export function pressAmount(frame: number, clickFrame: number, frames = PRESS_FRAMES): number {
  const d = frame - clickFrame;
  if (d <= 0 || d >= frames * 2) return 0;
  return d <= frames ? d / frames : 1 - (d - frames) / frames;
}

export type Pt = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };
export type PathKey = { t: number; x: number; y: number };

/** The cursor position at time `t` along keys like FauxCursor's path (linear between keys, held outside them). */
export function cursorOnPath(path: readonly PathKey[], t: number): Pt | null {
  const first = path[0];
  if (!first) return null;
  if (t <= first.t) return { x: first.x, y: first.y };
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1] as PathKey;
    const b = path[i] as PathKey;
    if (t <= b.t) {
      const p = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
      return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p };
    }
  }
  const last = path[path.length - 1] as PathKey;
  return { x: last.x, y: last.y };
}

/** 0 outside `rect`; after the cursor enters it ramps to 1 over `ramp` seconds, and ramps back to 0 after it leaves. */
export function hoverAmount(path: readonly PathKey[], rect: Rect, t: number, ramp = 0.2, step = 1 / 30): number {
  const inside = (at: number): boolean => {
    const p = cursorOnPath(path, at);
    return !!p && p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height;
  };
  const now = inside(t);
  let changed = t;
  const limit = Math.max(0, t - ramp);
  while (changed > limit && inside(changed) === now) changed -= step;
  if (inside(changed) === now) return now ? 1 : 0; // no change within the last `ramp` seconds
  const p = easeOut((t - changed) / ramp);
  return now ? p : 1 - p;
}

export const TOAST_IN_SECONDS = 0.35;
export const TOAST_OUT_SECONDS = 0.3;
export const TOAST_SLIDE_PX = 40;

/** A toast between `from` and `to` seconds: slides and fades in over 0.35 s, leaves over 0.3 s. */
export function toastState(t: number, from: number, to: number): { opacity: number; shift: number } {
  if (t < from || t > to) return { opacity: 0, shift: TOAST_SLIDE_PX };
  const inP = easeOut((t - from) / TOAST_IN_SECONDS);
  const outP = clamp01((t - (to - TOAST_OUT_SECONDS)) / TOAST_OUT_SECONDS);
  return { opacity: inP * (1 - outP), shift: TOAST_SLIDE_PX * (1 - inP) + 10 * outP };
}
