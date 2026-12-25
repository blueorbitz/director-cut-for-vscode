// Builds the extension (Node, CJS) and, when it exists, the webview app (browser, ESM).
import { existsSync } from 'node:fs';
import * as esbuild from 'esbuild';
import { buildRuntime } from './scripts/build-runtime.mjs';

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

const extension = {
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
  loader: { '.md': 'text', '.txt': 'text' },
  sourcemap: !production,
  minify: production,
  logLevel: 'info'
};

const webview = {
  entryPoints: ['webview/src/index.tsx'],
  outfile: 'dist/webview/index.js',
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  jsx: 'automatic',
  loader: { '.ttf': 'file', '.woff2': 'file' },
  sourcemap: !production,
  minify: production,
  logLevel: 'info'
};

const configs = [extension];
if (existsSync('webview/src/index.tsx')) configs.push(webview);

if (watch) {
  const contexts = await Promise.all(configs.map((c) => esbuild.context(c)));
  await Promise.all(contexts.map((c) => c.watch()));
  console.log('watching...');
} else {
  await Promise.all([...configs.map((c) => esbuild.build(c)), buildRuntime({ minify: production })]);
}
