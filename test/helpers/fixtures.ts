import type { Brief, Scene } from '../../src/core/schemas';

export function makeBrief(over: Partial<Brief> = {}): Brief {
  return {
    text: 'Show the new checkout',
    source: { type: 'folder', value: '.' },
    look: 'auto',
    lengthSeconds: 60,
    audience: 'engineers',
    tone: 'calm',
    brand: { name: 'Shop', color: '#2563eb', logo: '' },
    ...over
  };
}

export function makeScenes(n = 3): Scene[] {
  const kinds = ['faux', 'record', 'card'] as const;
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i + 1}`,
    title: `Scene ${i + 1}`,
    kind: kinds[i % 3] ?? 'faux',
    seconds: 10,
    narration: `Narration for scene ${i + 1}.`
  }));
}
