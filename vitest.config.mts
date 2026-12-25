import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Lets tests import .md and .txt files as text, like the esbuild text loader does in the bundle. Vite would turn a .txt
// into an asset URL, so the file is read here, before any other plugin sees it.
const isText = (id: string): boolean => /\.(md|txt)$/.test(id.split('?')[0] ?? '');
const rawText = {
  name: 'raw-text',
  enforce: 'pre' as const,
  load(id: string) {
    if (isText(id)) return { code: `export default ${JSON.stringify(readFileSync((id.split('?')[0] as string), 'utf8'))};`, map: null };
    return undefined;
  }
};
// The kit bundle is built from the extension's own React, so tests resolve react from the repo root too, never the copy a
// local runtime install may still hold in runtime/node_modules.
const root = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
export default defineConfig({
  plugins: [rawText],
  resolve: {
    alias: [
      { find: /^react$/, replacement: `${root}node_modules/react/index.js` },
      { find: /^react\/jsx-runtime$/, replacement: `${root}node_modules/react/jsx-runtime.js` },
      { find: /^react\/jsx-dev-runtime$/, replacement: `${root}node_modules/react/jsx-dev-runtime.js` },
      { find: /^react-dom\/server$/, replacement: `${root}node_modules/react-dom/server.node.js` },
      { find: /^react-dom\/client$/, replacement: `${root}node_modules/react-dom/client.js` },
      { find: /^react-dom$/, replacement: `${root}node_modules/react-dom/index.js` }
    ]
  },
  test: {
    include: ['test/unit/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20000,
    pool: 'forks'
  }
});
