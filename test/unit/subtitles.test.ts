import { describe, expect, it } from 'vitest';
import { buildCues, buildScriptMarkdown, formatTimestamp, sceneCues, splitText, toSrt, toVtt, totalLength } from '../../src/core/subtitles';

describe('formatTimestamp', () => {
  it('formats SRT and VTT', () => {
    expect(formatTimestamp(0)).toBe('00:00:00,000');
    expect(formatTimestamp(3661.5)).toBe('01:01:01,500');
    expect(formatTimestamp(3661.5, '.')).toBe('01:01:01.500');
    expect(formatTimestamp(-4)).toBe('00:00:00,000');
    expect(formatTimestamp(59.9996)).toBe('00:01:00,000');
  });
});

describe('splitText', () => {
  it('splits sentences', () => {
    expect(splitText('One. Two! Three?')).toEqual(['One.', 'Two!', 'Three?']);
  });
  it('wraps long sentences at word boundaries', () => {
    const long = Array.from({ length: 30 }, () => 'word').join(' ');
    const parts = splitText(long, 40);
    expect(parts.every((p) => p.length <= 40)).toBe(true);
    expect(parts.join(' ')).toBe(long);
  });
  it('returns nothing for empty text', () => {
    expect(splitText('  \n ')).toEqual([]);
  });
});

describe('sceneCues', () => {
  it('fills the range with no gaps or overlaps', () => {
    const cues = sceneCues('First sentence here. Second one is longer than the first. Third.', 10, 9);
    expect(cues[0]?.start).toBe(10);
    expect(cues[cues.length - 1]?.end).toBe(19);
    for (let i = 1; i < cues.length; i++) expect(cues[i]?.start).toBe(cues[i - 1]?.end);
  });
  it('merges chunks when the scene is too short', () => {
    const text = Array.from({ length: 10 }, (_, i) => `Sentence ${i}.`).join(' ');
    const cues = sceneCues(text, 0, 1);
    expect(cues.length).toBeLessThanOrEqual(2);
    expect(cues[cues.length - 1]?.end).toBe(1);
  });
  it('returns nothing without text or length', () => {
    expect(sceneCues('', 0, 5)).toEqual([]);
    expect(sceneCues('Hi.', 0, 0)).toEqual([]);
  });
});

describe('buildCues and output', () => {
  const scenes = [
    { id: 'a', narration: 'Hello there.', seconds: 5, audioSeconds: 4 },
    { id: 'b', narration: 'Second scene.', seconds: 6 },
    { id: 'c', narration: 'Third.', seconds: 3 }
  ];
  it('uses audio length when present and counts offsets for all scenes', () => {
    const cues = buildCues(scenes);
    expect(cues.map((c) => [c.start, c.end])).toEqual([
      [0, 4],
      [4, 10],
      [10, 13]
    ]);
    expect(buildCues(scenes, ['c'])).toEqual([{ start: 10, end: 13, text: 'Third.' }]);
    expect(totalLength(scenes)).toBe(13);
  });
  it('renders SRT', () => {
    expect(toSrt(buildCues(scenes).slice(0, 2))).toBe('1\n00:00:00,000 --> 00:00:04,000\nHello there.\n\n2\n00:00:04,000 --> 00:00:10,000\nSecond scene.\n');
  });
  it('renders VTT', () => {
    expect(toVtt(buildCues(scenes).slice(0, 1))).toBe('WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nHello there.\n');
  });
  it('renders script.md', () => {
    const md = buildScriptMarkdown('Demo', scenes.map((s) => ({ ...s, title: `T-${s.id}` })));
    expect(md).toContain('# Demo');
    expect(md).toContain('## 2. T-b (00:04, 6s)');
    expect(md).toContain('Second scene.');
  });
});
