import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = fileURLToPath(new URL('.', import.meta.url));
const publicGame = fileURLToPath(new URL('../../public/game/', import.meta.url));

function files(dir: string, test: (f: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const full = `${dir}/${n}`.replace(/\\/g, '/');
    return statSync(full).isDirectory() ? files(full, test) : test(full) ? [full] : [];
  });
}
const strip = (code: string): string => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const source = files(here, (f) => /\.(ts|tsx)$/.test(f) && !/\.test\.(ts|tsx)$/.test(f) && !f.includes('/testing/'));

describe('credits', () => {
  const credits = readFileSync(`${here}CREDITS.md`, 'utf8');
  it('lists every file under public/game with a licence', () => {
    const assets = files(publicGame, () => true).map((f) => f.slice(publicGame.replace(/\\/g, '/').length).replace(/^\//, ''));
    expect(assets.length).toBeGreaterThan(0);
    for (const a of assets) expect(credits, a).toContain(a);
    expect(credits).toMatch(/CC0/);
    expect(credits).toMatch(/Kenney/);
  });
  it('uses no sound files', () => {
    expect(files(publicGame, (f) => /\.(mp3|ogg|wav|m4a)$/i.test(f))).toEqual([]);
  });
});

describe('the game stores nothing and talks to nobody', () => {
  it('has no browser storage, cookie, socket or XHR code', () => {
    for (const f of source) {
      const code = strip(readFileSync(f, 'utf8'));
      expect(code, f).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|WebSocket|XMLHttpRequest|navigator\.sendBeacon|history\.(push|replace)State/);
    }
  });
  it('makes one fetch only: the start-screen preload of the bundled tilesheet', () => {
    const users = source.filter((f) => /\bfetch\(/.test(strip(readFileSync(f, 'utf8'))));
    expect(users.map((f) => f.split('/').pop())).toEqual(['preload.ts']);
    expect(readFileSync(users[0] as string, 'utf8')).toContain('TILESHEET_URL');
  });
  it('never evaluates or injects markup', () => {
    for (const f of source) {
      const code = strip(readFileSync(f, 'utf8'));
      expect(code, f).not.toMatch(/dangerouslySetInnerHTML|\beval\(|new Function\(|innerHTML|insertAdjacentHTML/);
    }
  });
  it('turns audio off in the Phaser config', () => {
    expect(readFileSync(`${here}render/boot.ts`, 'utf8')).toMatch(/noAudio:\s*true/);
  });
});
