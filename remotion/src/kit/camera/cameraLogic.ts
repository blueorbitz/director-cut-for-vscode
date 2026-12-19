// The maths of the camera presets. No imports, so the host unit tests can load this file as it is.
// Time is in seconds, positions are pixels of the 1920 by 1080 frame.

export type Pt = [number, number];
export type Box = [number, number, number, number];

/** The part of a clip event the camera needs. src/core/clipEvents.ts has the full shape. */
export interface EventLike {
  t: number;
  action: string;
  box?: Box;
  center?: Pt;
}

/** "click:2" is the second click of the clip, "type:1" the first typing, "last" the last event that has a box. */
export type EventRef = `${"click" | "type" | "scroll"}:${number}` | "last";
export type Target = EventRef | Pt | Box;

export interface Move {
  kind: "pushIn" | "pan" | "spotlight" | "follow";
  at: Target;
  /** pan: where the camera ends. Ignored by the other kinds. */
  panTo?: Target;
  /** seconds */
  from: number;
  to: number;
  /** 1.1 to 1.4, default 1.25 */
  scale?: number;
}

export const SCALE_MIN = 1.1;
export const SCALE_MAX = 1.4;
export const SCALE_DEFAULT = 1.25;
/** Ease in and out take this long, so a hold of the same length fits in a move of 1.8 s. */
export const RAMP_SECONDS = 0.6;
export const FOLLOW_LAG_SECONDS = 0.15;
export const SPOTLIGHT_DIM = 0.45;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export function clampScale(s: number | undefined): number {
  const v = typeof s === "number" && Number.isFinite(s) ? s : SCALE_DEFAULT;
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, v));
}

/** Cubic ease in and out, 0 to 1. */
export function ease(p: number): number {
  const x = clamp01(p);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** 0 before `from`, eased up to 1 over the ramp, 1 in the hold, eased down to 0 at `to`. */
export function envelope(t: number, from: number, to: number): number {
  if (t <= from || t >= to) return 0;
  const ramp = Math.min(RAMP_SECONDS, (to - from) / 3);
  if (t < from + ramp) return ease((t - from) / ramp);
  if (t > to - ramp) return ease((to - t) / ramp);
  return 1;
}

const boxCenter = (b: Box): Pt => [b[0] + b[2] / 2, b[1] + b[3] / 2];

export interface Resolved {
  point: Pt;
  box?: Box;
  /** false when an event ref matched nothing: the point is the frame center */
  ok: boolean;
}

/** Where a target is. An event ref that matches nothing resolves to the frame center with `ok` false. */
export function resolveTarget(target: Target, events: readonly EventLike[], frame: { width: number; height: number }): Resolved {
  const center: Pt = [frame.width / 2, frame.height / 2];
  if (Array.isArray(target)) {
    if (target.length === 4) return { point: boxCenter(target as Box), box: target as Box, ok: true };
    return { point: [target[0], target[1]], ok: true };
  }
  const withBox = events.filter((e) => e.box || e.center);
  let ev: EventLike | undefined;
  if (target === "last") ev = withBox[withBox.length - 1];
  else {
    const m = /^(click|type|scroll):(\d+)$/.exec(target);
    if (m) ev = events.filter((e) => e.action === m[1] && (e.box || e.center))[Number(m[2]) - 1];
  }
  if (!ev) return { point: center, ok: false };
  const box = ev.box;
  const point = ev.center ?? (box ? boxCenter(box) : center);
  return box ? { point, box, ok: true } : { point, ok: true };
}

export interface CameraState {
  scale: number;
  /** transform origin in frame pixels */
  origin: Pt;
  spotlight?: { box: Box; amount: number };
  /** event refs that matched nothing, so a check can report them */
  bad: string[];
}

const lerpPt = (a: Pt, b: Pt, p: number): Pt => [a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p];

/** Where the cursor's path (click and type events) is at time `t`, held before the first and after the last. */
export function pathAt(t: number, events: readonly EventLike[]): Pt | undefined {
  const pts = events.filter((e) => (e.action === "click" || e.action === "type") && (e.center || e.box));
  if (pts.length === 0) return undefined;
  const at = (e: EventLike): Pt => e.center ?? boxCenter(e.box as Box);
  const first = pts[0] as EventLike;
  if (t <= first.t) return at(first);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as EventLike;
    const b = pts[i] as EventLike;
    if (t <= b.t) return lerpPt(at(a), at(b), ease((t - a.t) / Math.max(1e-6, b.t - a.t)));
  }
  return at(pts[pts.length - 1] as EventLike);
}

/** The camera at time `t`. With no move active the scale is 1 about the frame center. */
export function cameraState(moves: readonly Move[], t: number, events: readonly EventLike[], frame: { width: number; height: number }): CameraState {
  const state: CameraState = { scale: 1, origin: [frame.width / 2, frame.height / 2], bad: [] };
  const sorted = [...moves].sort((a, b) => a.from - b.from);
  const note = (target: Target, r: Resolved): void => {
    if (!r.ok && typeof target === "string") state.bad.push(target);
  };
  for (const m of sorted) {
    const active = t > m.from && t < m.to;
    if (m.kind === "spotlight") {
      const r = resolveTarget(m.at, events, frame);
      if (t < m.from || t > m.to) continue;
      note(m.at, r);
      const pad = 16;
      const box: Box = r.box ? [r.box[0] - pad, r.box[1] - pad, r.box[2] + pad * 2, r.box[3] + pad * 2] : [r.point[0] - 160, r.point[1] - 100, 320, 200];
      const fade = Math.min(0.3, (m.to - m.from) / 3);
      const amount = clamp01(Math.min((t - m.from) / fade, (m.to - t) / fade));
      state.spotlight = { box, amount };
      continue;
    }
    if (!active) continue;
    const e = envelope(t, m.from, m.to);
    const scale = 1 + (clampScale(m.scale) - 1) * e;
    const a = resolveTarget(m.at, events, frame);
    note(m.at, a);
    state.scale = scale;
    if (m.kind === "pushIn") state.origin = a.point;
    else if (m.kind === "pan") {
      const b = resolveTarget(m.panTo ?? m.at, events, frame);
      note(m.panTo ?? m.at, b);
      state.origin = lerpPt(a.point, b.point, ease((t - m.from) / Math.max(1e-6, m.to - m.from)));
    } else {
      state.origin = pathAt(t - FOLLOW_LAG_SECONDS, events) ?? a.point;
    }
  }
  return state;
}

// ------------------------------------------------------------------ cursor, ripple and badge

export const TRAVEL_MIN_SECONDS = 0.5;
export const TRAVEL_MAX_SECONDS = 0.9;
export const TRAIL_SECONDS = 0.4;
export const RIPPLE_SECONDS = 0.5;
export const RIPPLE_RADIUS = 64;
/** A step badge stays at least this long after its event (R7.3). */
export const BADGE_MIN_SECONDS = 1.5;
export const BADGE_SIZE = 56;

/**
 * Where the cursor is at `t` when it visits the click and type events in order. It waits where it is, then glides to the
 * next event during the 0.5 to 0.9 s before that event, so it arrives as the click happens.
 */
export function cursorAt(t: number, events: readonly EventLike[]): Pt | undefined {
  const pts = events.filter((e) => (e.action === "click" || e.action === "type") && (e.center || e.box));
  if (pts.length === 0) return undefined;
  const at = (e: EventLike): Pt => e.center ?? boxCenter(e.box as Box);
  const first = pts[0] as EventLike;
  if (t <= first.t) return at(first);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as EventLike;
    const b = pts[i] as EventLike;
    if (t > b.t) continue;
    const travel = Math.min(TRAVEL_MAX_SECONDS, Math.max(TRAVEL_MIN_SECONDS, (b.t - a.t) / 2), Math.max(1e-6, b.t - a.t));
    const start = b.t - travel;
    if (t <= start) return at(a);
    return lerpPt(at(a), at(b), ease((t - start) / travel));
  }
  return at(pts[pts.length - 1] as EventLike);
}

/** Cursor positions over the last 0.4 s, oldest first, one per 0.04 s. Empty while the cursor is not moving. */
export function trailPoints(t: number, events: readonly EventLike[]): Pt[] {
  const now = cursorAt(t, events);
  if (!now) return [];
  const out: Pt[] = [];
  const steps = Math.round(TRAIL_SECONDS / 0.04);
  for (let i = steps; i >= 0; i--) {
    const p = cursorAt(Math.max(0, t - i * 0.04), events);
    if (p) out.push(p);
  }
  const last = out[0] as Pt;
  const moving = out.some((p) => Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) > 2);
  return moving ? out : [];
}

/** A ring at a click: grows to RIPPLE_RADIUS and fades over 0.5 s. null before the click and after the ring is gone. */
export function ripple(t: number, clickT: number): { radius: number; opacity: number } | null {
  const p = (t - clickT) / RIPPLE_SECONDS;
  if (p < 0 || p > 1) return null;
  return { radius: 8 + (RIPPLE_RADIUS - 8) * ease(p), opacity: 1 - p };
}

export interface BadgePlacement {
  x: number;
  y: number;
  from: number;
  to: number;
}

/**
 * Where a step badge for an event goes: its top-left corner is on the corner of the event's box (or its point), kept inside the
 * frame, and it shows from 0.2 s before the event until `hold` seconds after it (never under 1.5 s). null when the ref matches nothing.
 */
export function badgePlacement(
  at: Target,
  events: readonly EventLike[],
  frame: { width: number; height: number },
  hold = BADGE_MIN_SECONDS
): BadgePlacement | null {
  const r = resolveTarget(at, events, frame);
  if (!r.ok) return null;
  let eventT = 0;
  if (typeof at === "string") {
    const m = /^(click|type|scroll):(\d+)$/.exec(at);
    const list = m ? events.filter((e) => e.action === m[1] && (e.box || e.center)) : events.filter((e) => e.box || e.center);
    const ev = m ? list[Number(m[2]) - 1] : list[list.length - 1];
    eventT = ev ? ev.t : 0;
  }
  const corner: Pt = r.box ? [r.box[0], r.box[1]] : r.point;
  const x = Math.min(frame.width - BADGE_SIZE - 8, Math.max(8, corner[0] - BADGE_SIZE / 2));
  const y = Math.min(frame.height - BADGE_SIZE - 8, Math.max(8, corner[1] - BADGE_SIZE / 2));
  const from = Math.max(0, eventT - 0.2);
  return { x, y, from, to: eventT + Math.max(BADGE_MIN_SECONDS, hold) };
}