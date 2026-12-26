import { describe, expect, it } from 'vitest';
import { buildDigest, cachedDigest, componentNames, cssTokens, DIGEST_MAX_CHARS, labelsOf, scanUi, type DigestReader } from '../../src/app/uiDigest';

function memReader(files: Record<string, string>, mtimes: Record<string, number> = {}): DigestReader {
  return {
    async list(dir) {
      const prefix = dir ? `${dir}/` : '';
      const seen = new Map<string, boolean>();
      for (const f of Object.keys(files)) {
        if (!f.startsWith(prefix)) continue;
        const rest = f.slice(prefix.length);
        const i = rest.indexOf('/');
        seen.set(i < 0 ? rest : rest.slice(0, i), i >= 0);
      }
      return [...seen].map(([name, isDir]) => ({ name, dir: isDir })).sort((a, b) => a.name.localeCompare(b.name));
    },
    async read(f) {
      return files[f];
    },
    async mtimeMs(f) {
      return mtimes[f] ?? 1000;
    }
  };
}

const PROJECT = {
  'package.json': '{}',
  'src/extension.ts': 'export {}',
  'webview/src/App.tsx': 'export function App() { return <div><h1>Director Cut</h1><button title="Start building">Start</button></div>; }\nexport const Header = () => null;',
  'webview/src/styles/index.css': ':root { --bg: #101010; --accent: #4f8cff; }\nbody { font-family: "Segoe UI", sans-serif; }',
  'webview/src/secret.tsx': 'export const X = 1',
  'node_modules/x/ui.tsx': 'export const Nope = 1',
  '.env': 'A=1'
};

describe('uiDigest', () => {
  it('finds component names, labels and css tokens', () => {
    expect(componentNames('export default function Foo() {}\nexport const bar = 1\nexport class Baz {}')).toEqual(['Foo', 'Baz']);
    expect(labelsOf('<h1>Review</h1><b title="Go back">x</b><p>{a}</p>')).toEqual(['Review', 'Go back']);
    expect(cssTokens(':root{--a: 1px; --b:#fff;} p{font-family: Arial, sans-serif;}')).toEqual({ tokens: ['--a: 1px', '--b: #fff'], font: 'Arial, sans-serif' });
  });

  it('scans only UI dirs and skips node_modules and secrets', async () => {
    const scan = await scanUi(memReader(PROJECT));
    expect(scan.files).toEqual(['webview/src/App.tsx', 'webview/src/styles/index.css']);
    expect(scan.topFolders).toEqual(['src/', 'webview/']);
  });

  it('builds a deterministic digest with the real file list', async () => {
    const r = memReader(PROJECT);
    const a = await buildDigest(r, await scanUi(r));
    const b = await buildDigest(r, await scanUi(r));
    expect(a).toBe(b);
    expect(a).toContain('- webview/src/App.tsx (App, Header)');
    expect(a).toContain('--accent: #4f8cff');
    expect(a).toContain('font-family: "Segoe UI", sans-serif');
    expect(a).toContain('"Director Cut"');
    expect(a).toContain('"Start building"');
    expect(a).not.toContain('Nope');
    expect(a.length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
  });

  it('stays under the cap for a big project', async () => {
    const big: Record<string, string> = {};
    for (let i = 0; i < 120; i++) big[`webview/src/components/Component${i}.tsx`] = `export function Component${i}() { return <p>Label number ${i} here</p>; }`;
    const r = memReader(big);
    const text = await buildDigest(r, await scanUi(r));
    expect(text.length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
    expect(text).toContain('first 40');
  });

  it('says so when there is no UI folder', async () => {
    const r = memReader({ 'src/a.ts': '' });
    expect(await buildDigest(r, await scanUi(r))).toContain('No UI source folder was found');
  });

  it('reuses the cache until a UI file changes', async () => {
    const store = new Map<string, string>();
    const io = { read: async (f: string) => store.get(f), write: async (f: string, t: string) => void store.set(f, t) };
    const mt: Record<string, number> = {};
    const r = memReader(PROJECT, mt);
    const first = await cachedDigest(r, io, 'd.txt');
    expect(first.reused).toBe(false);
    expect((await cachedDigest(r, io, 'd.txt')).reused).toBe(true);
    mt['webview/src/App.tsx'] = 5000;
    const third = await cachedDigest(r, io, 'd.txt');
    expect(third.reused).toBe(false);
    expect(third.text).toBe(first.text);
  });
});
