// Builds the scene bundle of the runtime payload:
//   runtime/dist/dc-kit.js    the kit, Stageshow and React as one browser script (global DC)
//   runtime/dist/dc-kit.css   their styles
//   runtime/dist/gsap.min.js  GSAP, which the scene timeline uses
// The runtime installed in a project needs no React or bundler: the extension ships these built files.
// React, react-dom, lucide-react and GSAP come from the extension's own node_modules, never from runtime/node_modules.
//
//   node scripts/build-runtime.mjs [--production]
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const out = path.join(root, 'runtime', 'dist');
const production = process.argv.includes('--production');

/** Every bare import resolves from the repo root. */
const rootModules = {
  name: 'root-modules',
  setup(build) {
    build.onResolve({ filter: /^(react|react-dom|scheduler|lucide-react|htm)(\/.*)?$/ }, (args) => ({ path: require.resolve(args.path) }));
  }
};

/**
 * `new URL('./x.svg', import.meta.url).href` (Stageshow brand marks) has no meaning in a classic script. Each one becomes
 * an import of the file, which the dataurl loader inlines.
 */
const assetUrls = {
  name: 'asset-urls',
  setup(build) {
    build.onLoad({ filter: /[\\/]stageshow[\\/].*\.tsx?$/ }, (args) => {
      const src = readFileSync(args.path, 'utf8');
      if (!src.includes('import.meta.url')) return undefined;
      const imports = [];
      const code = src.replace(/new URL\((['"])(\.\/[^'"]+)\1,\s*import\.meta\.url\)\.href/g, (_, _q, file) => {
        const id = `__asset${imports.length}`;
        imports.push(`import ${id} from ${JSON.stringify(file)};`);
        return id;
      });
      return { contents: imports.join('\n') + '\n' + code, loader: args.path.endsWith('x') ? 'tsx' : 'ts', resolveDir: path.dirname(args.path) };
    });
  }
};

export async function buildRuntime({ minify = production } = {}) {
  mkdirSync(out, { recursive: true });
  await esbuild.build({
    entryPoints: { 'dc-kit': path.join(root, 'runtime', 'src', 'entry.ts') },
    outdir: out,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
    plugins: [rootModules, assetUrls],
    legalComments: 'eof',
    minify,
    logLevel: 'warning'
  });
  copyFileSync(require.resolve('gsap/dist/gsap.min.js'), path.join(out, 'gsap.min.js'));
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildRuntime();
  console.log(`runtime bundle written to ${path.relative(root, out)}`);
}
