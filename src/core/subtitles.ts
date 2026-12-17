// Subtitles from narration and measured audio lengths. Port of Kiro Crew's subtitles.py.
// Scenes run back to back. A scene's length is its audio length, or its planned seconds.

export const MAX_CUE_CHARS = 84;
export const MIN_CUE_SECONDS = 0.4;

export interface Cue {
  start: number;
  end: number;
  text: string;
}

export interface SubtitleScene {
  id: string;
  narration: string;
  /** Planned length in seconds. */
  seconds: number;
  /** Measured audio length in seconds, when audio exists. */
  audioSeconds?: number;
}

/** HH:MM:SS,mmm for SRT (sep ","), HH:MM:SS.mmm for VTT (sep "."). */
export function formatTimestamp(seconds: number, sep: ',' | '.' = ','): string {
  const total = Math.round(Math.max(seconds, 0) * 1000);
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const ms = total % 1000;
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${p2(h)}:${p2(m)}:${p2(s)}${sep}${String(ms).padStart(3, '0')}`;
}

export function toSrt(cues: readonly Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${formatTimestamp(c.start)} --> ${formatTimestamp(c.end)}\n${c.text}\n`).join('\n');
}

export function toVtt(cues: readonly Cue[]): string {
  const blocks = ['WEBVTT\n'];
  for (const c of cues) blocks.push(`${formatTimestamp(c.start, '.')} --> ${formatTimestamp(c.end, '.')}\n${c.text}\n`);
  return blocks.join('\n');
}

/** Splits narration into sentences, then wraps long ones at word boundaries. */
export function splitText(text: string, maxChars = MAX_CUE_CHARS): string[] {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const out: string[] = [];
  for (const part of clean.split(/(?<=[.!?])\s+/)) {
    if (part.length <= maxChars) {
      out.push(part);
      continue;
    }
    let line = '';
    for (const word of part.split(' ')) {
      if (line && line.length + 1 + word.length > maxChars) {
        out.push(line);
        line = word;
      } else {
        line = `${line} ${word}`.trim();
      }
    }
    if (line) out.push(line);
  }
  return out;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Cues for one scene, filling [start, start+length] with no gaps or overlaps. */
export function sceneCues(text: string, start: number, length: number): Cue[] {
  let chunks = splitText(text);
  if (chunks.length === 0 || length <= 0) return [];
  const maxChunks = Math.max(1, Math.floor(length / MIN_CUE_SECONDS));
  while (chunks.length > maxChunks) {
    const merged: string[] = [];
    for (let i = 0; i < chunks.length; i += 2) merged.push(chunks.slice(i, i + 2).join(' '));
    chunks = merged;
  }
  const weights = chunks.map((c) => Math.max(c.split(/\s+/).filter(Boolean).length, 1));
  const total = weights.reduce((a, b) => a + b, 0);
  const endAll = start + length;
  const cues: Cue[] = [];
  let t = start;
  chunks.forEach((chunk, i) => {
    const end = i === chunks.length - 1 ? endAll : t + (length * (weights[i] ?? 1)) / total;
    cues.push({ start: r3(t), end: r3(end), text: chunk });
    t = end;
  });
  return cues;
}

export function sceneLength(s: SubtitleScene): number {
  return s.audioSeconds !== undefined && s.audioSeconds > 0 ? s.audioSeconds : s.seconds;
}

/** Cues for all scenes, or only `onlyIds`. Offsets always count every scene. */
export function buildCues(scenes: readonly SubtitleScene[], onlyIds?: readonly string[]): Cue[] {
  const cues: Cue[] = [];
  let offset = 0;
  for (const s of scenes) {
    const len = sceneLength(s);
    if (!onlyIds || onlyIds.length === 0 || onlyIds.includes(s.id)) cues.push(...sceneCues(s.narration, offset, len));
    offset += len;
  }
  return cues;
}

export function totalLength(scenes: readonly SubtitleScene[]): number {
  return scenes.reduce((a, s) => a + sceneLength(s), 0);
}

/** script.md: the narration, scene by scene, with start times. */
export function buildScriptMarkdown(title: string, scenes: ReadonlyArray<SubtitleScene & { title: string }>): string {
  const lines = [`# ${title}`, ''];
  let offset = 0;
  scenes.forEach((s, i) => {
    const len = sceneLength(s);
    lines.push(`## ${i + 1}. ${s.title} (${formatTimestamp(offset, '.').slice(3, 8)}, ${Math.round(len)}s)`, '', s.narration.trim() || '_No narration._', '');
    offset += len;
  });
  return lines.join('\n');
}
