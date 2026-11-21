// `npm run perf`: the frame-time check with motion on, failing above the limits of game-design.md (median 20 ms, p95 33 ms).
// Local use only: CI runs the same spec without HC_PERF_STRICT and just reports the numbers.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const cli = require.resolve('@playwright/test/cli');
const result = spawnSync(process.execPath, [cli, 'test', 'e2e/perf.spec.ts', '--project=motion', '--reporter=list'], {
  stdio: 'inherit',
  env: { ...process.env, HC_PERF_STRICT: '1' },
});
process.exit(result.status ?? 1);
