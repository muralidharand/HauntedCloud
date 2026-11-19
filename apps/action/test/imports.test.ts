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

const specifiers = (text: string): string[] => [...text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)].map((m) => m[1] as string);
const strip = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('action sources', () => {
  const src = [...sources(join(app, 'src'))];
  const all = [...src, ...sources(join(app, 'test'))];

  it('scans the sources (the check is not vacuous)', () => {
    expect(src.length).toBeGreaterThan(6);
    expect(src.some((f) => specifiers(readFileSync(f, 'utf8')).includes('@hauntedcloud/engine'))).toBe(true);
  });

  it('imports the engine only through @hauntedcloud/engine and the theme only through @hauntedcloud/theme', () => {
    for (const f of all) {
      for (const s of specifiers(readFileSync(f, 'utf8'))) {
        if (s.startsWith('@hauntedcloud/engine')) expect(s, f).toBe('@hauntedcloud/engine');
        if (s.startsWith('@hauntedcloud/theme')) expect(s, f).toBe('@hauntedcloud/theme');
        expect(/packages[\\/](engine|theme)/.test(s), `${f} imports ${s}`).toBe(false);
      }
    }
  });

  it('never imports another app', () => {
    for (const f of all) {
      for (const s of specifiers(readFileSync(f, 'utf8'))) {
        expect(/apps[\\/](web|cli)|@hauntedcloud\/(web|cli)/.test(s), `${f} imports ${s}`).toBe(false);
      }
    }
  });

  it('imports @actions/github only in github.ts', () => {
    for (const f of src) {
      const uses = specifiers(readFileSync(f, 'utf8')).some((s) => s.startsWith('@actions/github'));
      expect(uses, f).toBe(f.endsWith('github.ts') && !f.endsWith('sticky.ts'));
    }
  });

  it('has no pull_request_target, child_process or terraform in src', () => {
    for (const f of src) {
      const code = strip(readFileSync(f, 'utf8'));
      expect(code, f).not.toMatch(/pull_request_target/);
      expect(code, f).not.toMatch(/child_process|execSync|spawn\(|\bexec\(/);
      expect(code, f).not.toMatch(/terraform/i);
    }
  });

  it('does not read cloud credentials', () => {
    for (const f of src) expect(strip(readFileSync(f, 'utf8')), f).not.toMatch(/AWS_|aws-sdk|@aws-sdk/);
  });
});
