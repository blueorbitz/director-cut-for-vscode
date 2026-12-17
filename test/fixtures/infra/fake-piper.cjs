// Fake Piper: reads stdin, writes a 16 kHz mono WAV of one second per 2 words to --output_file.
const fs = require('node:fs');
const i = process.argv.indexOf('--output_file');
const out = process.argv[i + 1];
if (process.env.FAKE_PIPER_FAIL) {
  console.error('model exploded');
  process.exit(3);
}
const text = fs.readFileSync(0, 'utf8');
const words = (text.match(/\S+/g) || []).length;
const frames = Math.round((words / 2) * 16000);
const data = Buffer.alloc(frames * 2);
const h = Buffer.alloc(44);
h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24);
h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
fs.writeFileSync(out, Buffer.concat([h, data]));
