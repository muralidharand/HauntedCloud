import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (name.endsWith('.ts')) yield p;
  }
}

/** Module specifiers of every `import ... from '...'`, `export ... from '...'` and `import('...')` in a source text. */
function specifiers(text: string): string[] {
  return [...text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)].map((m) => m[1] as string);
}

describe('CLI imports', () => {
  const files = [...sources(join(app, 'src')), ...sources(join(app, 'test'))];

  it('scans the sources (the check is not vacuous)', () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files.some((f) => specifiers(readFileSync(f, 'utf8')).includes('@hauntedcloud/engine'))).toBe(true);
  });

  it('reaches the engine only through @hauntedcloud/engine, never through a deep or relative path', () => {
    for (const f of files) {
      for (const s of specifiers(readFileSync(f, 'utf8'))) {
        if (s.startsWith('@hauntedcloud/engine')) expect(s, f).toBe('@hauntedcloud/engine');
        expect(/packages[\\/]engine/.test(s), `${f} imports ${s}`).toBe(false);
      }
    }
  });

  it('never imports the themed vocabulary or another app', () => {
    for (const f of files) {
      for (const s of specifiers(readFileSync(f, 'utf8'))) {
        expect(s.startsWith('@hauntedcloud/theme'), `${f} imports ${s}`).toBe(false);
        expect(/packages[\\/]theme|apps[\\/](web|action)|@hauntedcloud\/(web|action)/.test(s), `${f} imports ${s}`).toBe(false);
      }
    }
  });
});
