import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../../src/', import.meta.url));
const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = `${dir}${name}`;
    return statSync(full).isDirectory() ? filesUnder(`${full}/`) : full.endsWith('.ts') ? [full] : [];
  });
const importsOf = (file: string): string[] => [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1] as string);

describe('remediation code boundaries (tech.md, structure.md)', () => {
  const remediation = filesUnder(`${src}remediation/`);

  it('has no Node-only imports and no network or file API', () => {
    expect(remediation.length).toBeGreaterThan(15);
    for (const file of remediation) {
      for (const spec of importsOf(file)) expect(spec, file).not.toMatch(/^(node:|fs$|path$|child_process$|crypto$|os$|http|https$|net$)/);
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/\b(fetch|XMLHttpRequest|process\.|require\()/);
    }
  });

  it('is imported by nothing under parsers/, graph/ or analysis/ (the dependency points one way)', () => {
    for (const dir of ['parsers/', 'graph/', 'analysis/', 'scoring/']) {
      for (const file of filesUnder(`${src}${dir}`)) expect(importsOf(file).filter((s) => s.includes('remediation')), file).toEqual([]);
    }
  });

  it('never deletes a resource: there is no op that removes one', () => {
    const types = readFileSync(`${src}remediation/types.ts`, 'utf8');
    expect(types).not.toMatch(/op: z\.literal\('(delete|remove-resource|destroy)/);
  });
});
