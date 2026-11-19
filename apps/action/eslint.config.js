import js from '@eslint/js';
import tseslint from 'typescript-eslint';
export default tseslint.config(
  { ignores: ['node_modules', 'dist', 'coverage'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: { console: 'readonly', process: 'readonly' } },
  },
  {
    // The action imports the engine and the theme only through their public index, and never another app (structure.md).
    files: ['src/**/*.ts', 'test/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@hauntedcloud/engine/*', '**/packages/engine/**'], message: 'Import the engine only through @hauntedcloud/engine.' },
            { group: ['@hauntedcloud/theme/*', '**/packages/theme/**'], message: 'Import the theme only through @hauntedcloud/theme.' },
            { group: ['@hauntedcloud/cli', '@hauntedcloud/web', '**/apps/cli/**', '**/apps/web/**'], message: 'Apps never import each other.' },
          ],
        },
      ],
    },
  },
  {
    // GitHub's SDK is wrapped by github.ts so everything else works against the GithubClient interface.
    files: ['src/**/*.ts'],
    ignores: ['src/github.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@actions/github'], message: 'Only src/github.ts imports @actions/github.' }, { group: ['@hauntedcloud/engine/*', '**/packages/engine/**'], message: 'Import the engine only through @hauntedcloud/engine.' }, { group: ['@hauntedcloud/theme/*', '**/packages/theme/**'], message: 'Import the theme only through @hauntedcloud/theme.' }, { group: ['@hauntedcloud/cli', '@hauntedcloud/web', '**/apps/cli/**', '**/apps/web/**'], message: 'Apps never import each other.' }] }],
    },
  },
);
