import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { THEME, THEMED_WORDS, type ConceptId } from './theme';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
const WORDS = new RegExp('\\b(' + THEMED_WORDS.join('|') + ')', 'i');

function sourceFiles(dir: string, filter: (f: string) => boolean = () => true): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = `${dir}/${entry}`;
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full, filter));
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry) && filter(full)) out.push(full);
  }
  return out;
}
const strip = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/@hauntedcloud\/engine/gi, '').replace(/HauntedCloud/g, '');

describe('theme.ts is the only home of the themed words', () => {
  it('has one entry per concept, with a name, icon, label and meaning', () => {
    const ids = Object.keys(THEME) as ConceptId[];
    expect(ids.length).toBeGreaterThan(8);
    for (const id of ids) {
      const e = THEME[id];
      expect(e.name && e.icon && e.label && e.meaning).toBeTruthy();
      expect(id).not.toMatch(WORDS); // concept ids are engine terms
    }
  });
  const groups: [string, string[]][] = [
    ['game/model', sourceFiles(`${here}model`)],
    ['analyst', sourceFiles(`${root}src/analyst`, (f) => !f.endsWith('houses.ts'))],
    ['engine', sourceFiles(`${root}../../packages/engine/src`)],
  ];
  for (const [name, files] of groups) {
    it(`${name} has no themed words (${files.length} files)`, () => {
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) expect(strip(readFileSync(file, 'utf8')), file).not.toMatch(WORDS);
    });
  }
  it('has no random or wall-clock calls in the model', () => {
    for (const file of sourceFiles(`${here}model`)) expect(strip(readFileSync(file, 'utf8')), file).not.toMatch(/Math\.random|Date\.now|new Date\(/);
  });
  it('imports Phaser only in game/render and the dynamic MazeView', () => {
    const all = sourceFiles(`${root}src`);
    for (const file of all) {
      const code = readFileSync(file, 'utf8');
      if (/from ['"]phaser['"]|import\(['"]phaser['"]\)/.test(code)) expect(file.replace(/\\/g, '/')).toMatch(/\/game\/render\//);
    }
  });
});
