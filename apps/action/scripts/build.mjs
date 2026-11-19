// Bundles the action (and the engine and theme sources) with ncc: node scripts/build.mjs [outDir]
// The default outDir is dist/. The dist test calls it with a temp directory and compares the result with dist/.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = process.argv[2] ?? 'dist';

const require = createRequire(import.meta.url);
const nccPkg = require.resolve('@vercel/ncc/package.json');
const bin = JSON.parse(readFileSync(nccPkg, 'utf8')).bin;
const cli = join(dirname(nccPkg), typeof bin === 'string' ? bin : bin.ncc);

// One command, no timestamps, no machine paths in the output (ncc output is deterministic for the same sources).
const r = spawnSync(process.execPath, [cli, 'build', 'src/index.ts', '-o', outDir, '--no-cache', '--quiet'], { cwd: app, stdio: 'inherit' });
process.exit(r.status ?? 1);
