import { describe, expect, it } from 'vitest';
import { firstJsonObject, parseCriticAnswer } from '../../src/core/criticAnswer';

const answer = (o: unknown): string => JSON.stringify(o);

describe('firstJsonObject', () => {
  it('finds the object in text, in a code fence, and past a brace that is not JSON', () => {
    expect(firstJsonObject('Sure! {"a": 1} Done.')).toBe('{"a": 1}');
    expect(firstJsonObject('```json\n{"a": {"b": [1, 2]}}\n```')).toBe('{"a": {"b": [1, 2]}}');
    expect(firstJsonObject('use {braces} like this: {"ok": true}')).toBe('{"ok": true}');
  });
  it('is not fooled by braces and quotes inside strings', () => {
    expect(firstJsonObject('{"s": "a } b \\" { c"} tail')).toBe('{"s": "a } b \\" { c"}');
  });
  it('returns undefined when there is no complete object', () => {
    expect(firstJsonObject('no json here')).toBeUndefined();
    expect(firstJsonObject('{"a": ')).toBeUndefined();
    expect(firstJsonObject('')).toBeUndefined();
  });
});

describe('parseCriticAnswer (R5.1)', () => {
  const fix = { where: 'Page title (h1)', problem: 'too small', now: '18px', target: '40px bold', how: 'fontSize' };

  it('reads a full answer', () => {
    const r = parseCriticAnswer(answer({ score: 6, summary: 'Close, but small text.', fixes: [fix] }));
    expect(r).toEqual({ ok: true, answer: { score: 6, summary: 'Close, but small text.', seen: true, fixes: [fix] } });
  });

  it('reads an answer with text around it', () => {
    const r = parseCriticAnswer(`Here is my review:\n\`\`\`json\n${answer({ score: 8, summary: 'ok', fixes: [] })}\n\`\`\`\nHope it helps.`);
    expect(r.ok && r.answer.score).toBe(8);
  });

  it('accepts "fix" for "target", the name of the wanted value in the first shape', () => {
    const r = parseCriticAnswer(answer({ score: 5, summary: '', fixes: [{ where: 'Save', problem: 'p', fix: '#2563eb' }] }));
    expect(r.ok && r.answer.fixes[0]).toEqual({ where: 'Save', problem: 'p', target: '#2563eb' });
  });

  it('drops a fix with no place or no target, trims strings to 200 characters, and keeps six', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ where: `el${i}`, problem: 'x'.repeat(500), target: `${i + 10}px` }));
    const r = parseCriticAnswer(answer({ score: 3, summary: 'y'.repeat(400), fixes: [{ where: '', target: '1px' }, { where: 'a' }, 'text', null, ...many] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.answer.fixes).toHaveLength(6);
    expect(r.answer.fixes[0]?.where).toBe('el0');
    expect(r.answer.fixes[0]?.problem).toHaveLength(200);
    expect(r.answer.summary).toHaveLength(160);
  });

  it('clamps the score to 0..10 and treats a non-number as no score', () => {
    expect((parseCriticAnswer(answer({ score: 14, fixes: [fix] })) as { answer: { score: number } }).answer.score).toBe(10);
    expect((parseCriticAnswer(answer({ score: -3, fixes: [fix] })) as { answer: { score: number } }).answer.score).toBe(0);
    expect((parseCriticAnswer(answer({ score: 'high', fixes: [fix] })) as { answer: { score: null } }).answer.score).toBeNull();
  });

  it('text-only mode: seen false means no score even when the model sent one', () => {
    const r = parseCriticAnswer(answer({ seen: false, score: 9, summary: 'from code', fixes: [fix] }));
    expect(r.ok && r.answer).toMatchObject({ seen: false, score: null });
    const none = parseCriticAnswer(answer({ seen: false, score: null, summary: 'nothing to change', fixes: [] }));
    expect(none.ok).toBe(true);
  });

  it('is an error when there is no JSON, no list, or nothing usable (one failed round)', () => {
    expect(parseCriticAnswer('I think it looks fine.')).toEqual({ ok: false, error: 'The critic did not answer with JSON.' });
    expect(parseCriticAnswer(answer({ score: 5 }))).toEqual({ ok: false, error: 'The critic answer has no "fixes" list.' });
    expect(parseCriticAnswer(answer({ summary: 'x', fixes: [] })).ok).toBe(false);
    expect(parseCriticAnswer(answer({ score: 'x', fixes: [{ where: '' }] })).ok).toBe(false);
  });

  it('an answer of score 9 and no fixes is fine', () => {
    expect(parseCriticAnswer(answer({ score: 9, summary: 'Ship it.', fixes: [] })).ok).toBe(true);
  });
});
