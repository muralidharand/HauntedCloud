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
    // The CLI imports the engine only through its public index and never the themed vocabulary (structure.md, cli-and-pr-bot.md).
    files: ['src/**/*.ts', 'test/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@hauntedcloud/engine/*', '**/packages/engine/**'], message: 'Import the engine only through @hauntedcloud/engine.' },
            { group: ['@hauntedcloud/theme', '@hauntedcloud/theme/*', '**/packages/theme/**'], message: 'The CLI uses the plain vocabulary of the engine, never the themed one.' },
            { group: ['@hauntedcloud/action', '**/apps/action/**', '**/apps/web/**'], message: 'Apps never import each other.' },
          ],
        },
      ],
    },
  },
);
