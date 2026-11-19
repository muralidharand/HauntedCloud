// Bundles the CLI (and the engine source) into one file: node apps/cli/dist/haunted.js
import { build } from 'esbuild';

await build({
  entryPoints: ['src/haunted.ts'],
  outfile: 'dist/haunted.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);",
  },
  logLevel: 'info',
});
