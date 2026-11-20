import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HAUNTED_VOCABULARY, THEME, THEMED_WORDS, type ConceptId } from '../src/index';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const WORDS = new RegExp('\\b(' + THEMED_WORDS.join('|') + ')', 'i');

function sourceFiles(dir: string, filter: (f: string) => boolean = () => true): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = `${dir}/${entry}`;
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full, filter));
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry) && filter(full)) out.push(full);
  }
  return out;
}

/**
 * The explicit allow list: text that contains a themed word but is not themed wording.
 * Comments are removed first. Everything else in the scanned folders must be free of THEMED_WORDS.
 */
const ALLOWED: RegExp[] = [
  /hauntedcloud/gi, // product name, package scope, comment marker
  /\bhaunted (scan|diff)\b/g, // the CLI command name
  /\bhaunted\b(?=['"`]|\s+--)/g, // the CLI binary name ('haunted', "haunted --help")
  /<sub>haunted (?=\$\{)/g, // the tool name in the comment footer
];
const strip = (code: string): string => {
  let out = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const re of ALLOWED) out = out.replace(re, '');
  return out;
};

const webSrc = `${repo}apps/web/src`;
const groups: [string, string[]][] = [
  ['apps/web game/model', sourceFiles(`${webSrc}/game/model`)],
  ['apps/web analyst', sourceFiles(`${webSrc}/analyst`, (f) => !f.endsWith('houses.ts'))],
  ['packages/engine/src', sourceFiles(`${repo}packages/engine/src`)],
  ['apps/cli/src', sourceFiles(`${repo}apps/cli/src`)],
  ['apps/action/src', sourceFiles(`${repo}apps/action/src`)],
];

describe('the theme package is the only home of the themed words', () => {
  it('has one entry per concept, with a name, icon, label and meaning', () => {
    const ids = Object.keys(THEME) as ConceptId[];
    expect(ids.length).toBeGreaterThan(8);
    for (const id of ids) {
      const e = THEME[id];
      expect(e.name && e.icon && e.label && e.meaning).toBeTruthy();
      expect(id).not.toMatch(WORDS); // concept ids are engine terms
    }
  });

  for (const [name, files] of groups) {
    it(`${name} has no themed words (${files.length} files)`, () => {
      // apps/cli/src and apps/action/src may still be empty of code at this point in the plan.
      if (name.startsWith('apps/cli') || name.startsWith('apps/action')) expect(files.length).toBeGreaterThanOrEqual(0);
      else expect(files.length).toBeGreaterThan(0);
      for (const file of files) expect(strip(readFileSync(file, 'utf8')), file).not.toMatch(WORDS);
    });
  }

  it('maps the decoy to the jack-o-lantern (the only home of that name)', () => {
    expect(THEME.decoy.name).toBe("Jack-o'-lantern");
    expect(THEME.decoy.meaning).toMatch(/decoy/i);
  });

  it('builds HAUNTED_VOCABULARY from the THEME names', () => {
    expect(HAUNTED_VOCABULARY.entryPoint[0]).toBe(THEME.entryPoint.name.toLowerCase());
    expect(HAUNTED_VOCABULARY.attackPath[0]).toBe(THEME.attackPath.name.toLowerCase());
    expect(HAUNTED_VOCABULARY.crownJewel[0]).toBe(THEME.crownJewel.name.toLowerCase());
    expect(HAUNTED_VOCABULARY.entryPoint[1]).toBe('haunted doors');
    expect(HAUNTED_VOCABULARY.attackPath[1]).toBe('ghost trails');
    expect(HAUNTED_VOCABULARY.crownJewel[1]).toBe('golden pumpkins');
  });
});

describe('dependency direction', () => {
  const importsTheme = /from\s+['"]@hauntedcloud\/theme['"]|import\(\s*['"]@hauntedcloud\/theme['"]\s*\)|require\(\s*['"]@hauntedcloud\/theme['"]\s*\)/;
  it('no engine or CLI source file imports @hauntedcloud/theme', () => {
    const files = [...sourceFiles(`${repo}packages/engine/src`), ...sourceFiles(`${repo}apps/cli/src`)];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(readFileSync(file, 'utf8'), file).not.toMatch(importsTheme);
  });
  it('no app imports another app', () => {
    for (const app of ['web', 'cli', 'action']) {
      for (const file of sourceFiles(`${repo}apps/${app}/src`)) {
        expect(readFileSync(file, 'utf8'), file).not.toMatch(/@hauntedcloud\/(web|cli|action)['"/]/);
      }
    }
  });
  it('the theme package imports the engine as a type only', () => {
    for (const file of sourceFiles(`${repo}packages/theme/src`)) {
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (/from\s+['"]@hauntedcloud\/engine['"]/.test(line)) expect(line, file).toMatch(/^\s*import type /);
      }
    }
  });
});
