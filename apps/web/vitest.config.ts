import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  // A .tf file is its text, as in the Next build (tf-loader.cjs).
  plugins: [{ name: 'tf-as-text', transform: (code, id) => (id.endsWith('.tf') ? { code: `export default ${JSON.stringify(code)};`, map: null } : null) }],
  resolve: {
    alias: {
      '@fixtures': path.resolve(here, '../../fixtures'),
      '@': path.resolve(here, 'src'),
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
    // Component tests opt in with `// @vitest-environment jsdom` at the top of the file.
  },
});
