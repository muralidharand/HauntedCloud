import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** The analyst view is the "lights on" mode: plain security terms only (game-design.md, structure.md). */
const HALLOWEEN = /haunt|ghost|pumpkin|\bfog\b|cursed|crypt|zombie|coffin|garlic|lantern|wraith|spooky|skeleton|possessed|menace/i;

const dir = fileURLToPath(new URL('.', import.meta.url));
// houses.ts holds the fixed names of the sample clouds (manor, asylum, possessed-lab).
const SKIP = new Set(['houses.ts']);

describe('plain security wording', () => {
  const files = readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.(ts|tsx)$/.test(f) && !SKIP.has(f));

  it('checks the analyst source files', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  for (const file of files) {
    it(`${file} has no Halloween names`, () => {
      const code = readFileSync(`${dir}/${file}`, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/@hauntedcloud\/engine/gi, '')
        .replace(/HauntedCloud/g, '');
      expect(code).not.toMatch(HALLOWEEN);
    });
  }
});

/** The UI maps engine results to styles and text; it never traverses the graph itself (blast-radius spec, Requirement 11.3). */
describe('the analyst view computes no security results', () => {
  const TRAVERSAL = /\b(bfs|dfs|dijkstra|shortestPath|successors|predecessors|neighbors|neighbours|adjacency|queue)\b|\bwhile\s*\(/i;
  const files = readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.(ts|tsx)$/.test(f));

  for (const file of files) {
    it(`${file} has no graph traversal code`, () => {
      const code = readFileSync(`${dir}/${file}`, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect(code).not.toMatch(TRAVERSAL);
    });
  }

  it('reads the blast radius only from the engine', () => {
    const source = readFileSync(`${dir}/blast.ts`, 'utf8');
    expect(source).toContain("from '@hauntedcloud/engine'");
    expect(source).toMatch(/blastRadius\(/);
    expect(source).toMatch(/leakSimulation\(/);
  });
});
