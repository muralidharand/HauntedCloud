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
  it('ships only the four credited CC0 sound files, each with its pack licence', () => {
    const sounds = files(publicGame, (f) => /\.(mp3|ogg|wav|m4a|flac)$/i.test(f)).map((f) => f.split('/').pop());
    expect(sounds.sort()).toEqual(['alarm.ogg', 'footstep.ogg', 'key.ogg', 'ward.ogg']);
    for (const name of sounds) expect(credits, name as string).toContain(`sfx/${name}`);
    for (const lic of ['sfx/LICENSE-rpg-audio.txt', 'sfx/LICENSE-impact-sounds.txt']) expect(readFileSync(`${publicGame}${lic}`, 'utf8')).toMatch(/CC0/);
  });
  it('loads no sound before the player turns sound on (Phaser audio stays off)', () => {
    const code = strip(readFileSync(`${here}ui/sound.ts`, 'utf8'));
    expect(code).toMatch(/if \(!soundStore\.on\(\)\) return;/);
    expect(code).not.toMatch(/autoplay/);
  });
});

describe('the game stores nothing and talks to nobody', () => {
  it('has no browser storage, cookie, socket or XHR code (the one preference module excepted)', () => {
    for (const f of source.filter((x) => !x.endsWith('/ui/storage.ts'))) {
      const code = strip(readFileSync(f, 'utf8'));
      expect(code, f).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|WebSocket|XMLHttpRequest|navigator\.sendBeacon|history\.(push|replace)State/);
    }
  });
  it('keeps only four named preference flags in localStorage, in the one storage module, and never reads or writes an upload', () => {
    const code = strip(readFileSync(`${here}ui/storage.ts`, 'utf8'));
    expect(code).not.toMatch(/sessionStorage|indexedDB|document\.cookie/);
    const keys = [...code.matchAll(/'(hauntedcloud:[a-z-]+:v1)'/g)].map((m) => m[1]).sort();
    expect(keys).toEqual(['hauntedcloud:coach-seen:v1', 'hauntedcloud:intro-seen:v1', 'hauntedcloud:reduce-motion:v1', 'hauntedcloud:sound:v1']);
    const users = source.filter((x) => /readFlag|writeFlag/.test(strip(readFileSync(x, 'utf8'))) && !x.endsWith('/ui/storage.ts'));
    for (const u of users) expect(strip(readFileSync(u, 'utf8')), u).not.toMatch(/(read|write)Flag\([^)]*(upload|file|plan|text)/i);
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
