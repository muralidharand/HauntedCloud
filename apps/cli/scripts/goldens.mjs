// Rewrites apps/cli/test/golden/** from the current CLI output: npm run goldens -w apps/cli
// The golden test itself never writes; this script is the only writer.
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'haunted-goldens-'));
const out = join(tmp, 'cases.mjs');
try {
  await build({
    entryPoints: ['test/golden/cases.ts'],
    outfile: out,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    // keep import.meta.url of cases.ts meaningful: the bundle lives in tmp, so tell it where the repo is
    define: { 'import.meta.url': JSON.stringify(pathToFileURL(resolve('test/golden/cases.ts')).href) },
    logLevel: 'error',
  });
  const { goldenCases, GOLDEN_DIR } = await import(pathToFileURL(out).href);
  let n = 0;
  for (const c of goldenCases()) {
    const file = join(GOLDEN_DIR, c.path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, c.stdout);
    n++;
  }
  console.log(`wrote ${n} golden files`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
