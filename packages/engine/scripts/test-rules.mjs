// `npm run test:rules`: runs the rule tests (test/rules). No rule exists yet (src/rules is absent), so
// there are no rule tests; say so explicitly instead of passing silently.
import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const dir = new URL('../test/rules/', import.meta.url);
const hasTests = existsSync(dir) && readdirSync(dir, { recursive: true }).some((f) => String(f).endsWith('.test.ts'));
if (!hasTests) {
  console.log('test:rules: NO RULE TESTS FOUND. packages/engine/test/rules has no *.test.ts files (no rules exist yet in src/rules). Nothing was run. Detection mappings are tested by `npm run test:engine`.');
  process.exit(0);
}
const r = spawnSync('npx', ['vitest', 'run', 'test/rules'], { stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);
