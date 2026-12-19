// L2: the rendered page as text, for a model that cannot see it (scene-polish R6.3, R5.5). At most 1.5 KB.
import type { FrameProbe } from '../../core/ports';

export const MAP_MAX_CHARS = 1500;

const px = (n: number): string => `${Math.round(n)}px`;

function under(p: FrameProbe, x: number, y: number): string | undefined {
  const hit = p.ids.find((i) => x >= i.x && x <= i.x + i.w && y >= i.y && y <= i.y + i.h);
  if (hit) return `element ${hit.id}`;
  const text = p.texts.find((t) => x >= t.x - 8 && x <= t.x + t.w + 8 && y >= t.y - 8 && y <= t.y + t.h + 8);
  return text ? `text "${text.t.slice(0, 30)}"` : undefined;
}

/**
 * A short text map: the window box and its share of the frame, the smallest and the usual text size, the elements with an id,
 * and for each frame where the cursor is and what is under it. Cut to 1.5 KB.
 */
export function l2(frames: Array<{ frame: number; probe?: FrameProbe }>): string {
  const probes = frames.filter((f): f is { frame: number; probe: FrameProbe } => !!f.probe);
  if (probes.length === 0) return '';
  const first = probes[0]!.probe;
  const lines: string[] = [`Layout map (frame ${first.size.w} by ${first.size.h}):`];
  const win = probes.find((f) => f.probe.window)?.probe.window;
  if (win) lines.push(`Window: x ${win.x}, y ${win.y}, ${win.w} by ${win.h}, ${Math.round((win.w / first.size.w) * 100)}% of the width.`);
  const sizes = probes.flatMap((f) => f.probe.texts.filter((t) => t.t.length >= 3).map((t) => t.fs)).sort((a, b) => a - b);
  if (sizes.length) {
    const small = probes.flatMap((f) => f.probe.texts).filter((t) => t.t.length >= 3).sort((a, b) => a.fs - b.fs)[0];
    lines.push(`Text sizes: smallest ${small?.fs}px ("${small?.t.slice(0, 30)}"), usual ${sizes[Math.floor(sizes.length / 2)]}px.`);
  }
  const ids = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (const f of probes) for (const i of f.probe.ids) if (!ids.has(i.id)) ids.set(i.id, i);
  if (ids.size) lines.push(`Elements: ${[...ids.entries()].slice(0, 12).map(([id, b]) => `${id} (x ${b.x}, y ${b.y}, ${b.w} by ${b.h})`).join('; ')}.`);
  const seen = new Set<string>();
  for (const f of probes) for (const [k, n] of Object.entries(f.probe.marks)) if (n > 0) seen.add(k);
  lines.push(`Live details seen: ${seen.size ? [...seen].join(', ') : 'none'}.`);
  for (const f of probes) {
    const c = f.probe.cursor;
    if (!c) continue;
    const at = under(f.probe, c.x, c.y);
    lines.push(`Frame ${f.frame}: cursor at (${px(c.x)}, ${px(c.y)})${c.click ? ', clicking' : ''}${at ? `, over ${at}` : ''}.`);
  }
  const text = lines.join('\n');
  return text.length <= MAP_MAX_CHARS ? text : `${text.slice(0, MAP_MAX_CHARS - 4)}\n...`;
}
