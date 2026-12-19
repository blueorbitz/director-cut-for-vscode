// What happened in a recorded clip, in the units a scene uses (scene-polish design 7.1).
//
// remotion/capture.mjs writes events.json as { version, viewport, events: [{ t, action, selector, bbox, ... }] }: `t` is
// seconds from the start of the clip (the spike in scripts/spikes/RESULT.md measured it within one frame of the clip) and
// `bbox` is { x, y, width, height } in viewport pixels. The scene draws the clip with objectFit "contain" in a frame, so a
// box in viewport pixels has to be scaled and moved into frame pixels before an overlay or a camera can aim at it.

export type ClipEventAction = 'click' | 'type' | 'scroll' | 'goto';

export interface ClipEvent {
  /** seconds from the start of the clip, which is also the start of the scene */
  t: number;
  action: ClipEventAction;
  /** x, y, width, height in frame pixels. Missing for a goto. */
  box?: [number, number, number, number];
  /** center of the box in frame pixels */
  center?: [number, number];
  /** the selector the capture used, only for a label */
  selector?: string;
  /** number of characters typed, never the text */
  chars?: number;
}

export const MAX_CLIP_EVENTS = 30;
/** Two events of the same kind on the same element closer than this are one event. */
export const MERGE_WITHIN_SECONDS = 0.25;

/** The events list of a parsed events.json, in either file form (a bare array or { events: [] }). */
export function eventList(raw: unknown): Array<Record<string, unknown>> {
  const list = Array.isArray(raw) ? raw : (raw as { events?: unknown } | null | undefined)?.events;
  return Array.isArray(list) ? list.filter((e): e is Record<string, unknown> => typeof e === 'object' && e !== null) : [];
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function bboxOf(v: unknown): [number, number, number, number] | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const b = v as Record<string, unknown>;
  const x = num(b.x);
  const y = num(b.y);
  const w = num(b.width);
  const h = num(b.height);
  if (x === undefined || y === undefined || w === undefined || h === undefined || w <= 0 || h <= 0) return undefined;
  return [x, y, w, h];
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * Events in frame pixels, in time order, for a frame of `frame.width` by `frame.height`.
 * - Keeps click, type, scroll (with an element box) and goto. Everything else is dropped: wait, end, and `refused`,
 *   which marks a secret field, so nothing about such a field travels on.
 * - An event with no usable box is dropped, except goto.
 * - Same action on the same selector within 0.25 s becomes one event with the union of the boxes.
 * - At most 30 events are kept: the first, then evenly spread.
 */
export function normalizeEvents(raw: unknown, frame: { width: number; height: number }): ClipEvent[] {
  const root = Array.isArray(raw) ? undefined : (raw as { viewport?: { width?: unknown; height?: unknown } } | null | undefined);
  const vw = num(root?.viewport?.width) ?? frame.width;
  const vh = num(root?.viewport?.height) ?? frame.height;
  if (vw <= 0 || vh <= 0) return [];
  const scale = Math.min(frame.width / vw, frame.height / vh);
  const ox = (frame.width - vw * scale) / 2;
  const oy = (frame.height - vh * scale) / 2;

  const out: ClipEvent[] = [];
  for (const e of eventList(raw)) {
    const t = num(e.t);
    const action = e.action;
    if (t === undefined || t < 0) continue;
    if (action !== 'click' && action !== 'type' && action !== 'scroll' && action !== 'goto') continue;
    const selector = typeof e.selector === 'string' && e.selector ? e.selector : undefined;
    const b = bboxOf(e.bbox);
    if (!b && action !== 'goto') continue;
    const ev: ClipEvent = { t: Math.round(t * 1000) / 1000, action };
    if (selector) ev.selector = selector;
    if (b) {
      const box: [number, number, number, number] = [round1(b[0] * scale + ox), round1(b[1] * scale + oy), round1(b[2] * scale), round1(b[3] * scale)];
      ev.box = box;
      ev.center = [round1(box[0] + box[2] / 2), round1(box[1] + box[3] / 2)];
    }
    const chars = num(e.chars);
    if (action === 'type' && chars !== undefined) ev.chars = Math.max(0, Math.floor(chars));
    out.push(ev);
  }
  out.sort((a, b) => a.t - b.t);

  const merged: ClipEvent[] = [];
  let lastT = 0; // time of the newest event in the last group, so a burst of keystrokes chains into one event
  for (const ev of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.action === ev.action && prev.selector === ev.selector && ev.t - lastT <= MERGE_WITHIN_SECONDS && prev.action !== 'goto') {
      lastT = ev.t;
      if (prev.box && ev.box) {
        const x0 = Math.min(prev.box[0], ev.box[0]);
        const y0 = Math.min(prev.box[1], ev.box[1]);
        const x1 = Math.max(prev.box[0] + prev.box[2], ev.box[0] + ev.box[2]);
        const y1 = Math.max(prev.box[1] + prev.box[3], ev.box[1] + ev.box[3]);
        prev.box = [round1(x0), round1(y0), round1(x1 - x0), round1(y1 - y0)];
        prev.center = [round1(x0 + (x1 - x0) / 2), round1(y0 + (y1 - y0) / 2)];
      }
      if (prev.chars !== undefined || ev.chars !== undefined) prev.chars = (prev.chars ?? 0) + (ev.chars ?? 0);
      continue;
    }
    merged.push(ev);
    lastT = ev.t;
  }
  if (merged.length <= MAX_CLIP_EVENTS) return merged;
  const picked: ClipEvent[] = [];
  for (let i = 0; i < MAX_CLIP_EVENTS; i++) {
    const at = Math.round((i * (merged.length - 1)) / (MAX_CLIP_EVENTS - 1));
    const ev = merged[at];
    if (ev) picked.push(ev);
  }
  return picked;
}

/** How many events of each action there are: { click: 2, type: 1 }. Refs such as "click:2" count from 1 up to this number. */
export function countActions(events: readonly ClipEvent[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of events) if (e.box) out[e.action] = (out[e.action] ?? 0) + 1;
  return out;
}

/**
 * One line per event for the builder's task text: `3.2s click [x,y,w,h] "#save"`. `clean` is the redactor, applied to the
 * selector, which is the only free text an event carries.
 */
export function describeEvents(events: ClipEvent[], clean: (s: string) => string = (s) => s): string[] {
  return events.map((e) => {
    const box = e.box ? ` [${e.box.map((n) => Math.round(n)).join(',')}]` : '';
    const label = e.selector ? ` ${JSON.stringify(clean(e.selector).slice(0, 60))}` : '';
    const typed = e.chars !== undefined ? ` (${e.chars} chars)` : '';
    return `${e.t.toFixed(1)}s ${e.action}${box}${label}${typed}`;
  });
}
