import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['node_modules', 'dist', 'coverage'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node scripts (build, goldens, test runners) use Node globals.
    files: ['scripts/**/*.{js,mjs,cjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    // The engine runs in the browser and in Node: no Node-only APIs in src.
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['fs', 'fs/*', 'node:*', 'child_process', 'path', 'os'], message: 'No Node-only APIs in packages/engine/src.' },
            { group: ['**/apps/**', '@hauntedcloud/web', '@hauntedcloud/cli', '@hauntedcloud/action'], message: 'The engine never imports from apps/*.' },
          ],
        },
      ],
    },
  },
);
