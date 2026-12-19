// Pure helpers for the card layouts. No imports, so the host unit tests can load this file as it is.

export interface CardMotion {
  /** 0 to 1 */
  opacity: number;
  /** px to add to translateY: negative while entering, positive while leaving */
  shift: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeOut = (p: number) => 1 - Math.pow(1 - clamp01(p), 3);

export const CARD_ENTER_SECONDS = 0.5;
export const CARD_LEAVE_SECONDS = 0.4;
export const CARD_RISE_PX = 24;
export const CARD_DROP_PX = 12;

/** Enter 0.5 s (rise 24 px, fade, ease out), hold, leave 0.4 s at the end (fade, 12 px drop). */
export function cardMotion(frame: number, fps: number, durationInFrames: number): CardMotion {
  const enter = easeOut(frame / (fps * CARD_ENTER_SECONDS));
  const leaveFrames = fps * CARD_LEAVE_SECONDS;
  const leave = clamp01((frame - (durationInFrames - leaveFrames)) / leaveFrames);
  return {
    opacity: enter * (1 - leave),
    shift: -CARD_RISE_PX * (1 - enter) + CARD_DROP_PX * leave,
  };
}

/** Rows of a list enter one after another, `gap` seconds apart, after the card itself has started. */
export function rowEnter(index: number, frame: number, fps: number, gap = 0.15, delay = 0.25): number {
  return easeOut((frame - (delay + index * gap) * fps) / (fps * 0.4));
}

/** `text` cut to `max` characters with an ellipsis. Never cuts a string that fits. */
export function clipText(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return t.slice(0, Math.max(0, max - 1)).trimEnd() + "\u2026";
}

/** The percent in a value like "87%" as 0 to 1, or null when the value is not a percent. */
export function percentOf(value: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(value);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? clamp01(n / 100) : null;
}

/** Eight rising points (0 to 1) for a sparkline, the same every time. */
export function sparkline(count = 8): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const trend = i / (count - 1);
    const wobble = Math.sin(i * 2.1) * 0.08;
    out.push(clamp01(0.15 + trend * 0.7 + wobble));
  }
  return out;
}

/** Initials for an avatar: the first letters of the first two words, upper case. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((p) => p.charAt(0).toUpperCase());
  return letters.join("") || "?";
}

/** Type sizes of the layouts in px. Every body text is at least MIN_BODY_PX (R8.5). */
export const CARD_TYPE = {
  title: 80,
  subtitle: 40,
  eyebrow: 28,
  value: 160,
  label: 32,
  note: 28,
  listTitle: 64,
  item: 36,
  quote: 56,
  by: 36,
  role: 28,
} as const;
export const MIN_BODY_PX = 28;

/** Text limits, in characters. */
export const CARD_LIMITS = { title: 60, subtitle: 90, label: 40, note: 90, item: 60, quote: 160, by: 40, role: 50 } as const;
