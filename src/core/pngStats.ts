// Reads the PNG files the layout checks render (8-bit RGB or RGBA, no interlacing: what the HyperFrames snapshot writes) and measures them.
// Pure: it takes the bytes and returns numbers. No dependency.
import { inflateSync } from 'node:zlib';

export interface Png {
  width: number;
  height: number;
  channels: 3 | 4;
  /** width * height * channels bytes */
  data: Uint8Array;
}

/** Decodes a PNG, or returns undefined when it is not one this reads (wrong type, interlaced, damaged). */
export function decodePng(bytes: Uint8Array): Png | undefined {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 33 || b.toString('ascii', 1, 4) !== 'PNG') return undefined;
  let o = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat: Buffer[] = [];
  while (o + 8 <= b.length) {
    const len = b.readUInt32BE(o);
    const type = b.toString('ascii', o + 4, o + 8);
    const body = b.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8] ?? 0;
      colorType = body[9] ?? 0;
      interlace = body[12] ?? 0;
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (!width || !height || depth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) return undefined;
  const channels = colorType === 6 ? 4 : 3;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return undefined;
  }
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return undefined;
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)] ?? 0;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? (out[y * stride + x - channels] ?? 0) : 0;
      const up = y > 0 ? (out[(y - 1) * stride + x] ?? 0) : 0;
      const c = x >= channels && y > 0 ? (out[(y - 1) * stride + x - channels] ?? 0) : 0;
      let v = raw[y * (stride + 1) + 1 + x] ?? 0;
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) {
        const p = a + up - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      }
      out[y * stride + x] = v & 255;
    }
  }
  return { width, height, channels, data: out };
}

const luma = (p: Png, x: number, y: number): number => {
  const i = (y * p.width + x) * p.channels;
  return 0.2126 * (p.data[i] ?? 0) + 0.7152 * (p.data[i + 1] ?? 0) + 0.0722 * (p.data[i + 2] ?? 0);
};

/** Share (0 to 1) of the cells of a cols x rows grid whose luma varies by less than 2 (nothing is drawn there). */
export function emptyShare(p: Png, cols = 16, rows = 9): number {
  let empty = 0;
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const x0 = Math.floor((cx * p.width) / cols);
      const x1 = Math.floor(((cx + 1) * p.width) / cols);
      const y0 = Math.floor((cy * p.height) / rows);
      const y1 = Math.floor(((cy + 1) * p.height) / rows);
      let n = 0;
      let sum = 0;
      let sum2 = 0;
      for (let y = y0; y < y1; y += 3) {
        for (let x = x0; x < x1; x += 3) {
          const l = luma(p, x, y);
          n++;
          sum += l;
          sum2 += l * l;
        }
      }
      const mean = n ? sum / n : 0;
      if (Math.sqrt(Math.max(0, (n ? sum2 / n : 0) - mean * mean)) < 2) empty++;
    }
  }
  return empty / (cols * rows);
}

/** Mean absolute luma difference between two frames, 0 to 1. Frames of different sizes count as fully different. */
export function meanDiff(a: Png, b: Png): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  let n = 0;
  let sum = 0;
  for (let y = 0; y < a.height; y += 4) {
    for (let x = 0; x < a.width; x += 4) {
      sum += Math.abs(luma(a, x, y) - luma(b, x, y));
      n++;
    }
  }
  return n ? sum / n / 255 : 0;
}
