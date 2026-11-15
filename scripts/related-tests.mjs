// Run only the engine tests that belong to the file that was just edited. Used by the
// "engine-property-tests-on-save" hook (.kiro/hooks/hauntedcloud.json, docs/HOOKS.md).
//
// Kiro delivers the event to a command hook as JSON on STDIN (the saved file path and the session
// context). The documentation does not name the field, so this script looks through every string of the
// JSON for a path of an existing TypeScript file under packages/engine (src or test). Then, in order:
//   1. an edited test file                 -> run that test file
//   2. tests named after the edited file   -> run them (src/analysis/fix-cost.ts runs test/**/fix-cost.test.ts
//                                             and test/**/fix-cost.*.test.ts, so unit AND property tests)
//   3. no such tests                       -> npx vitest related <file> --run (the tests that import it)
//   4. no edited engine file in the input  -> npx vitest --run --changed (tests related to git-changed files)
// Step 2 exists because almost every test imports `src/index`, which re-exports every module: `vitest related`
// alone selects about 42 of 48 test files for any edit and is barely faster than the full suite.
// Run from the repository root; vitest runs inside packages/engine. The full suite stays `npm run test:engine`.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ENGINE = path.join(ROOT, 'packages', 'engine');

function readStdin() {
  if (process.stdin.isTTY) return '';
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function* strings(value) {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const item of value) yield* strings(item);
  else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) yield* strings(item);
}

/** The first string that is an existing .ts file inside packages/engine/src or packages/engine/test, relative to packages/engine. */
export function findEditedFile(stdinText) {
  let candidates;
  try {
    candidates = [...strings(JSON.parse(stdinText))];
  } catch {
    candidates = stdinText.trim() === '' ? [] : [stdinText.trim()];
  }
  for (const candidate of candidates) {
    if (!/\.ts$/.test(candidate) || candidate.length > 500) continue;
    const absolute = path.resolve(ROOT, candidate);
    const relative = path.relative(ENGINE, absolute);
    if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
    if (!/^(src|test)[\\/]/.test(relative)) continue;
    if (existsSync(absolute)) return relative.split(path.sep).join('/');
  }
  return undefined;
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

/** Test files named after an edited source file: `<name>.test.ts` and `<name>.<anything>.test.ts` anywhere under test/. */
export function testsNamedAfter(file) {
  const name = path.basename(file, '.ts');
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const own = new RegExp(`^${escaped}(\\.[^.]+)*\\.test\\.ts$`);
  const found = [];
  for (const candidate of walk(path.join(ENGINE, 'test'))) {
    if (own.test(path.basename(candidate))) found.push(path.relative(ENGINE, candidate).split(path.sep).join('/'));
  }
  return found.sort();
}

/** The vitest arguments and a one-line reason for an edited file (undefined = nothing found in the hook input). */
export function plan(file) {
  if (file === undefined) return { args: ['vitest', '--run', '--changed'], why: 'no edited engine file in the hook input: running the tests related to the changed files (--changed)' };
  if (/^test\/.*\.test\.ts$/.test(file)) return { args: ['vitest', '--run', file], why: `edited test file ${file}` };
  const named = testsNamedAfter(file);
  if (named.length > 0) return { args: ['vitest', '--run', ...named], why: `${file}: ${named.length} test file(s) named after it (${named.join(', ')})` };
  return { args: ['vitest', 'related', file, '--run'], why: `${file}: no test is named after it, running the tests that import it (vitest related)` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { args, why } = plan(findEditedFile(readStdin()));
  console.log(why);
  const result = spawnSync('npx', args, { cwd: ENGINE, stdio: 'inherit', shell: true });
  process.exit(result.status ?? 1);
}
