// Reads the duration of an MP4 from its movie header (mvhd) without ffprobe. Returns seconds, or undefined.
const fs = require('node:fs');

function findBox(buf, type, start, end) {
  let pos = start;
  while (pos + 8 <= end) {
    let size = buf.readUInt32BE(pos);
    const name = buf.toString('latin1', pos + 4, pos + 8);
    let header = 8;
    if (size === 1) {
      size = Number(buf.readBigUInt64BE(pos + 8));
      header = 16;
    } else if (size === 0) size = end - pos;
    if (size < header) return undefined;
    if (name === type) return { start: pos + header, end: Math.min(end, pos + size) };
    pos += size;
  }
  return undefined;
}

function mp4Info(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 16 || buf.toString('latin1', 4, 8) !== 'ftyp') return undefined;
  const moov = findBox(buf, 'moov', 0, buf.length);
  if (!moov) return { bytes: buf.length, seconds: undefined };
  const mvhd = findBox(buf, 'mvhd', moov.start, moov.end);
  if (!mvhd) return { bytes: buf.length, seconds: undefined };
  const version = buf[mvhd.start];
  const timescale = version === 1 ? buf.readUInt32BE(mvhd.start + 20) : buf.readUInt32BE(mvhd.start + 12);
  const duration = version === 1 ? Number(buf.readBigUInt64BE(mvhd.start + 24)) : buf.readUInt32BE(mvhd.start + 16);
  return { bytes: buf.length, seconds: timescale ? duration / timescale : undefined };
}

module.exports = { mp4Info };
