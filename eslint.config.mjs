// Layer rules (design D2):
//   core   -> nothing above it, no `vscode`
//   agent  -> core only; `vscode` only in vsCodeModelClient.ts
//   infra  -> core only, no `vscode`
//   app    -> core, agent, infra; no `vscode`
//   ui     -> app (and core types); may use `vscode`
//   src/extension.ts wires everything and is not restricted.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const vscodeBan = { name: 'vscode', message: 'Only ui/*, extension.ts and agent/vsCodeModelClient.ts may import vscode.' };

const ban = (layers) => ({
  group: layers.flatMap((l) => [`**/${l}`, `**/${l}/**`]),
  message: `This layer must not import from ${layers.join(', ')}. See design D2.`
});

const layerRule = (paths, patterns) => ({
  '@typescript-eslint/no-restricted-imports': ['error', { paths, patterns }]
});

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'spike/**', 'runtime/**', 'brag-output/**', '.vscode-test/**', 'coverage/**', 'webview/dist/**', '.director-cut/**', 'test/integration/.build/**', 'test/webview/.out/**', '.browsers/**', '.tmp-runtime/**', '.npm-cache/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      'no-undef': 'off',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }]
    }
  },
  {
    files: ['**/*.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' }
  },
  {
    files: ['src/core/**/*.ts'],
    rules: layerRule([vscodeBan], [ban(['agent', 'app', 'infra', 'ui'])])
  },
  {
    files: ['src/agent/**/*.ts'],
    ignores: ['src/agent/vsCodeModelClient.ts'],
    rules: layerRule([vscodeBan], [ban(['app', 'infra', 'ui'])])
  },
  {
    files: ['src/agent/vsCodeModelClient.ts'],
    rules: layerRule([], [ban(['app', 'infra', 'ui'])])
  },
  {
    files: ['src/infra/**/*.ts'],
    rules: layerRule([vscodeBan], [ban(['agent', 'app', 'ui'])])
  },
  {
    files: ['src/app/**/*.ts'],
    rules: layerRule([vscodeBan], [ban(['ui'])])
  },
  {
    files: ['src/ui/**/*.ts'],
    rules: layerRule([], [{ ...ban(['agent', 'infra']), allowTypeImports: true }])
  }
);
