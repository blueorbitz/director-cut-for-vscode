// A small PNG reader for tests: 8-bit RGB or RGBA, no interlacing (what the HyperFrames snapshot writes).
import fs from "node:fs";
import zlib from "node:zlib";

/** @returns {{ width: number, height: number, channels: number, data: Buffer }} data is width*height*channels bytes */
export function readPng(file) {
  const b = fs.readFileSync(file);
  if (b.toString("ascii", 1, 4) !== "PNG") throw new Error("not a PNG: " + file);
  let o = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  const idat = [];
  while (o < b.length) {
    const len = b.readUInt32BE(o);
    const type = b.toString("ascii", o + 4, o + 8);
    const body = b.subarray(o + 8, o + 8 + len);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      colorType = body[9];
      if (body[12] !== 0) throw new Error("interlaced PNG is not supported");
    } else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    o += 12 + len;
  }
  if (depth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error(`unsupported PNG: depth ${depth} type ${colorType}`);
  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels] : 0;
      const up = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0;
      let v = row[x];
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

/** Alpha of a pixel, 255 when the PNG has no alpha channel. */
export const alphaAt = (png, x, y) => (png.channels === 4 ? png.data[(y * png.width + x) * 4 + 3] : 255);

export const lumaAt = (png, x, y) => {
  const i = (y * png.width + x) * png.channels;
  return 0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2];
};

/** Standard deviation of luma over the whole image: near 0 means a blank frame. */
export function lumaSpread(png) {
  let sum = 0;
  let sum2 = 0;
  const n = png.width * png.height;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const l = lumaAt(png, x, y);
      sum += l;
      sum2 += l * l;
    }
  }
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sum2 / n - mean * mean));
}

/** Count of pixels darker than `max` luma inside a rect (x, y, w, h). */
export function darkPixels(png, rect, max = 70) {
  let count = 0;
  const [rx, ry, rw, rh] = rect;
  for (let y = Math.max(0, ry); y < Math.min(png.height, ry + rh); y++) {
    for (let x = Math.max(0, rx); x < Math.min(png.width, rx + rw); x++) if (lumaAt(png, x, y) < max) count++;
  }
  return count;
}
