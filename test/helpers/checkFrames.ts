// A fake frame renderer for the layout checks and the critic: writes real PNG files, a JPEG where asked, and a probe per frame.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { CheckedFrame, FrameProbe } from '../../src/core/ports';
import { encodePng } from './pngEncode';

export const probe = (fs: number, over: Partial<FrameProbe> = {}): FrameProbe => ({
  size: { w: 1920, h: 1080 },
  texts: [{ t: 'checkout-web is healthy today', x: 300, y: 300, w: 500, h: 30, fs, color: 'rgb(0,0,0)' }],
  marks: { caret: 1, skeleton: 1, toast: 1, stagger: 1 },
  window: { x: 134, y: 76, w: 1651, h: 929 },
  cursor: { x: 500, y: 400, click: false },
  ids: [],
  ...over
});

/** `fs` is the font size of the text in every probe. Each frame has its own text and live marks, so a faux scene counts as lively. */
export function renderer(fs: number, over: Partial<FrameProbe> = {}) {
  return async (sceneDir: string, frames: Array<{ frame: number; jpeg?: boolean }>): Promise<CheckedFrame[]> => {
    const dir = path.join(sceneDir, 'check');
    await fsp.mkdir(dir, { recursive: true });
    const out: CheckedFrame[] = [];
    for (const [i, f] of frames.entries()) {
      const png = path.join(dir, `f${f.frame}.png`);
      await fsp.writeFile(png, encodePng(64, 36, (x, y) => [(x * 9 + i * 40) % 255, (y * 13) % 255, (i * 50) % 255]));
      const item: CheckedFrame = {
        frame: f.frame,
        png,
        probe: probe(fs, {
          marks: { caret: i % 2, skeleton: i === 0 ? 1 : 0, toast: i === 5 ? 1 : 0, stagger: i === 2 ? 1 : 0 },
          texts: [{ t: `row ${i} of the table today`, x: 300, y: 300, w: 500, h: 30, fs, color: 'rgb(0,0,0)' }],
          ...over
        })
      };
      if (f.jpeg) {
        item.jpg = path.join(dir, `f${f.frame}.jpg`);
        await fsp.writeFile(item.jpg, `fake-jpeg-${f.frame}`);
      }
      out.push(item);
    }
    return out;
  };
}
