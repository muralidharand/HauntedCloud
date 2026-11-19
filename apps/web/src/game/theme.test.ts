import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));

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

describe('game code rules', () => {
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
