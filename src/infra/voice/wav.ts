import { promises as fsp } from 'node:fs';
import { PortError } from '../../core/ports';

export const WORDS_PER_SECOND = 2.5;

/** Estimated speaking time. Port of Kiro Crew voiceover.estimate_duration. */
export function estimateDuration(text: string): number {
  const words = text.match(/\S+/g)?.length ?? 0;
  return Math.round((words / WORDS_PER_SECOND) * 1000) / 1000;
}

/** Duration in seconds from a WAV header. Port of Kiro Crew voiceover.measure_duration (no ffprobe fallback). */
export function wavDuration(buf: Buffer): number {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new PortError('VOICE_FAILED', 'The voice engine did not produce a WAV file.');
  }
  let byteRate = 0;
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (id === 'fmt ' && pos + 8 + 16 <= buf.length) {
      byteRate = buf.readUInt32LE(pos + 8 + 8);
    } else if (id === 'data') {
      if (byteRate <= 0) break;
      const available = buf.length - (pos + 8);
      // Streaming writers leave 0 or 0xFFFFFFFF here: use what is in the file.
      const bytes = size === 0 || size === 0xffffffff || size > available ? available : size;
      return Math.round((bytes / byteRate) * 1000) / 1000;
    }
    pos += 8 + size + (size % 2);
  }
  throw new PortError('VOICE_FAILED', 'Cannot measure the WAV file: no fmt or data chunk.');
}

export async function measureWav(file: string): Promise<number> {
  return wavDuration(await fsp.readFile(file));
}

/** Wraps raw 16-bit little-endian mono PCM in a WAV header. */
export function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
