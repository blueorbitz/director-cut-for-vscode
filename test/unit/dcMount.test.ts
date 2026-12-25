// DC.mount from the built scene bundle (runtime/dist/dc-kit.js), run in jsdom: tags become kit parts, attributes become
// props, the timeline draws the frame it is seeked to, and a wrong tag names itself.
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
// jsdom has no types in this repo, and the root tsconfig has no DOM lib: the page is typed by what the test reads.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string, o: object) => { window: unknown } };

interface El {
  textContent: string | null;
  style: Record<string, string>;
}
interface Doc {
  querySelector(s: string): El | null;
  body: El;
}

const root = path.resolve(__dirname, '..', '..');
let kit = '';
let gsap = '';

beforeAll(async () => {
  const mod = (await import(path.join(root, 'scripts', 'build-runtime.mjs'))) as { buildRuntime: (o?: { minify?: boolean }) => Promise<string> };
  const out = await mod.buildRuntime({ minify: false });
  kit = readFileSync(path.join(out, 'dc-kit.js'), 'utf8');
  gsap = readFileSync(path.join(out, 'gsap.min.js'), 'utf8');
}, 120000);

const scene = {
  id: 's1',
  title: 'T',
  brand: { name: 'Acme', color: '#2563eb' },
  fps: 30,
  width: 1920,
  height: 1080,
  audioSeconds: 2,
  padding: 0,
  durationInFrames: 60,
  audio: '',
  cues: [{ start: 0, end: 2, text: 'Hello there' }],
  data: { label: 'from data' }
};

interface Dc {
  mount(sel: string): { seek(t: number): unknown; duration(): number };
  props(id: string, v: Record<string, unknown>): void;
  component(name: string, fn: unknown): void;
  tags(): { kit: string[]; stageshow: string[] };
  h: (...a: unknown[]) => unknown;
  frame: { useCurrentFrame(): number };
}

function page(markup: string, sceneJs = '') {
  const dom = new JSDOM(
    `<!doctype html><html><body><div id="stage" data-composition-id="s1">${markup}<script type="application/json" id="dc-props">${JSON.stringify(scene)}</script></div></body></html>`,
    { runScripts: 'outside-only', pretendToBeVisual: true }
  );
  const w = dom.window as unknown as { eval(s: string): unknown; DC: Dc; document: Doc };
  w.eval(gsap);
  w.eval(kit);
  if (sceneJs) w.eval(sceneJs);
  return w;
}

describe('DC.mount', () => {
  it('renders kit parts and plain HTML, and registers a timeline as long as the scene', () => {
    const w = page('<dc-scene-frame><h1 class="t" style="font-size: 80px; --x: 1">Title</h1></dc-scene-frame>');
    const tl = w.DC.mount('#stage');
    expect(tl.duration()).toBeCloseTo(2);
    const h1 = w.document.querySelector('[data-dc-tree] h1.t') as El;
    expect(h1.textContent).toBe('Title');
    expect(h1.style.fontSize).toBe('80px');
    // Captions come from $scene.cues by default inside SceneFrame.
    expect(w.document.body.textContent).toContain('Hello there');
  });

  it('draws the frame the timeline is seeked to', () => {
    const w = page('<x-frame-number></x-frame-number>', `DC.component("FrameNumber", function FrameNumber() { return DC.h("b", null, "f" + DC.frame.useCurrentFrame()); });`);
    const tl = w.DC.mount('#stage');
    expect(w.document.querySelector('b')?.textContent).toBe('f0');
    tl.seek(1);
    expect(w.document.querySelector('b')?.textContent).toBe('f30');
    tl.seek(0.5);
    expect(w.document.querySelector('b')?.textContent).toBe('f15');
  });

  it('parses JSON attributes, $data and DC.props', () => {
    const js = `DC.component("Show", function Show(p) { return DC.h("i", null, JSON.stringify([p.focusX, p.list, p.label, p.fn ? p.fn() : null])); });
DC.props("#a", { fn: function () { return "fn"; } });`;
    const w = page('<x-show id="a" focus-x="1.5" list="[1,2]" label="$data.label"></x-show>', js);
    w.DC.mount('#stage');
    expect(w.document.querySelector('i')?.textContent).toBe(JSON.stringify([1.5, [1, 2], 'from data', 'fn']));
  });

  it('builds parts with DC.html and kit hooks, and gives an x- part the scene', () => {
    const js = `const { html, kit } = DC;
DC.component("Typed", function Typed(p) { const s = kit.useTyped("billing", 0, 10); return html\`<p class="q">\${p.scene.title}:\${s}</p>\`; });`;
    const w = page('<x-typed></x-typed>', js);
    const tl = w.DC.mount('#stage');
    expect(w.document.querySelector('p.q')?.textContent).toBe('T:');
    tl.seek(0.5);
    expect(w.document.querySelector('p.q')?.textContent).toBe('T:billi');
  });

  it('names an unknown tag', () => {
    const w = page('<dc-no-such-part></dc-no-such-part>');
    expect(() => w.DC.mount('#stage')).toThrow(/Unknown tag <dc-no-such-part>/);
  });

  it('lists the tags a scene can use', () => {
    const w = page('');
    const t = w.DC.tags();
    for (const k of ['dc-scene-frame', 'dc-recorded-clip', 'dc-zoom', 'dc-card-stage', 'dc-title-card', 'dc-auto-camera', 'dc-captions']) expect(t.kit).toContain(k);
    for (const k of ['ss-window', 'ss-phone', 'ss-notification', 'ss-button']) expect(t.stageshow).toContain(k);
  });
});
