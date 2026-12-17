import { defineConfig } from 'vitest/config';

// Lets tests import .md files as text, like the esbuild text loader does in the bundle.
const rawMarkdown = {
  name: 'raw-markdown',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (id.endsWith('.md')) return { code: `export default ${JSON.stringify(code)};`, map: null };
    return undefined;
  }
};

export default defineConfig({
  plugins: [rawMarkdown],
  test: {
    include: ['test/unit/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20000,
    pool: 'forks'
  }
});
