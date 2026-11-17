// Used by playwright.config.ts as the web server command.
//  1. Normal production build into .next (what is deployed). It must contain no test hook.
//  2. Production build with NEXT_PUBLIC_E2E=1 into .next-e2e (has window.__hcTest for the tests).
//  3. Serve the second build on the port given as the first argument.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.argv[2] ?? '3200';
const nextBin = path.join(root, '..', '..', 'node_modules', 'next', 'dist', 'bin', 'next');

function build(env) {
  const result = spawnSync(process.execPath, [nextBin, 'build'], { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

build({ NEXT_PUBLIC_E2E: '', NEXT_DIST_DIR: '.next' });
const staticDir = path.join(root, '.next', 'static');
if (!existsSync(staticDir)) {
  console.error('normal build produced no .next/static');
  process.exit(1);
}
const leaked = filesUnder(staticDir).filter((f) => f.endsWith('.js') && /__hcTest|__hcMaze/.test(readFileSync(f, 'utf8')));
if (leaked.length > 0) {
  console.error(`test hook found in the normal build: ${leaked.join(', ')}`);
  process.exit(1);
}

build({ NEXT_PUBLIC_E2E: '1', NEXT_DIST_DIR: '.next-e2e' });

const server = spawn(process.execPath, [nextBin, 'start', '-p', port], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, NEXT_PUBLIC_E2E: '1', NEXT_DIST_DIR: '.next-e2e' },
});
const stop = () => server.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => process.exit(code ?? 0));
