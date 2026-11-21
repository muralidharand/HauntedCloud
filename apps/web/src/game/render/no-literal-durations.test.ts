import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const here = path.resolve(__dirname, '..');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });

// A numeric literal duration, delay or timer outside render/motion.ts (game-design.md: every duration is a token).
const LITERAL = [
  /\bduration\s*:\s*\d/,
  /\bdelay\s*:\s*\d/,
  /\bsetTimeout\s*\([^)]*,\s*[1-9]\d*/,
  /\bsetInterval\s*\([^)]*,\s*[1-9]\d*/,
  /\.animate\s*\([^)]*\bduration\s*:\s*\d/,
  /\.shake\s*\(\s*\d/,
  /\.fadeIn\s*\(\s*\d/,
  /\.fadeOut\s*\(\s*\d/,
  /\bpan\s*\([^)]*,\s*\d{2,}/,
];

describe('no literal durations in render/ and ui/', () => {
  it('every duration comes from render/motion.ts', () => {
    const offenders: string[] = [];
    for (const dir of ['render', 'ui']) {
      for (const file of files(path.join(here, dir))) {
        if (file.endsWith(path.join('render', 'motion.ts'))) continue;
        readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
          const code = line.replace(/\/\/.*$/, '');
          if (LITERAL.some((re) => re.test(code))) offenders.push(`${path.relative(here, file)}:${i + 1}: ${line.trim()}`);
        });
      }
    }
    expect(offenders).toEqual([]);
  });
});
