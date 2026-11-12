import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const parsersDir = fileURLToPath(new URL('../../src/parsers', import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

/** Module specifiers imported (static and dynamic) or required by a source file. */
function imports(path: string): string[] {
  const text = readFileSync(path, 'utf8');
  const found: string[] = [];
  for (const m of text.matchAll(/(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)) found.push(m[1] as string);
  return found;
}

const NODE_ONLY = /^(node:|fs$|fs\/|path$|os$|child_process$|worker_threads$|crypto$|http$|https$|net$|stream$|url$|util$|zlib$)/;

describe('src/parsers architecture', () => {
  const all = files(parsersDir);

  it('has source files to check', () => {
    expect(all.length).toBeGreaterThan(0);
  });

  it('uses no Node-only modules and nothing from apps/*', () => {
    for (const file of all) {
      for (const spec of imports(file)) {
        expect(NODE_ONLY.test(spec), `${relative(parsersDir, file)} imports ${spec}`).toBe(false);
        expect(spec.includes('apps/'), `${relative(parsersDir, file)} imports ${spec}`).toBe(false);
      }
    }
  });

  it('never evals or builds functions from input', () => {
    for (const file of all) {
      const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(/\beval\s*\(|new\s+Function\s*\(/.test(code), relative(parsersDir, file)).toBe(false);
    }
  });

  it('does not log to the console', () => {
    for (const file of all) {
      const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(/console\./.test(code), relative(parsersDir, file)).toBe(false);
    }
  });

  it('keeps the evaluator independent of the bundled action list and of everything but the matcher and types', () => {
    const allowed: Record<string, string[]> = {
      'iam/match.ts': [],
      'iam/evaluate.ts': ['./match', './types'],
    };
    for (const [rel, specs] of Object.entries(allowed)) {
      expect(imports(join(parsersDir, rel)).sort(), rel).toEqual([...specs].sort());
    }
  });

  it('no module outside the display helpers imports the action list', () => {
    for (const file of all) {
      const rel = relative(parsersDir, file).replace(/\\/g, '/');
      if (rel === 'iam/actions.ts' || rel === 'iam/actions-display.ts') continue;
      for (const spec of imports(file)) {
        expect(/(^|\/)actions$/.test(spec), `${rel} imports ${spec}`).toBe(false);
      }
    }
  });
});
