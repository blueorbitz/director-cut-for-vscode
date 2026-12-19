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
export default defineConfig({
  plugins: [rawText],
  test: {
    include: ['test/unit/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20000,
    pool: 'forks'
  }
});
