import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as c from './constants';

const steering = readFileSync(fileURLToPath(new URL('../../../../../.kiro/steering/game-design.md', import.meta.url)), 'utf8');
const start = steering.indexOf('## Maze game values');
const section = steering.slice(start, steering.indexOf('\n## ', start + 5));
const row = (name: string): string => {
  const line = section.split('\n').find((l) => l.startsWith(`| ${name}`) || l.startsWith(`| \`${name}\``));
  if (line === undefined) throw new Error(`row not found: ${name}`);
  return line;
};
const num = (text: string, re: RegExp): number => {
  const m = re.exec(text);
  if (m === null) throw new Error(`no match for ${re}`);
  return Number(m[1]);
};

describe('constants.ts equals the "Maze game values" table in game-design.md', () => {
  it('MAX_ROOMS', () => expect(c.MAX_ROOMS).toBe(num(row('MAX_ROOMS').split('|')[2] ?? '', /(\d+)\./)));
  it('grid values', () => {
    const grid = row('Tile grid');
    expect(c.TILE_SIZE).toBe(num(grid, /`TILE_SIZE` = (\d+)/));
    expect(c.ROOM_W).toBe(num(grid, /`ROOM_W` = (\d+)/));
    expect(c.ROOM_H).toBe(num(grid, /`ROOM_H` = (\d+)/));
    expect(c.MARGIN).toBe(num(grid, /`MARGIN` = (\d+)/));
    expect(c.MIN_RING_GAP).toBe(num(grid, /`MIN_RING_GAP` = (\d+)/));
    expect(c.SANCTUM_HALF).toBe(num(grid, /`SANCTUM_HALF` = (\d+)/));
    expect(c.MIN_ROOM_GAP).toBe(num(grid, /`MIN_ROOM_GAP` = (\d+)/));
  });
  it('ports', () => {
    const ports = row('Ports');
    expect(c.PORT_OFFSETS_H.length).toBe(num(ports, /(\d+) ports on each horizontal/));
    expect(c.PORT_OFFSETS_V.length).toBe(num(ports, /(\d+) on each vertical/));
    expect([...c.PORT_OFFSETS_H]).toEqual([...(/x offsets ([\d, ]+)\)/.exec(ports)?.[1] ?? '').split(',').map(Number)]);
    expect([...c.PORT_OFFSETS_V]).toEqual([...(/y offsets ([\d, ]+)\)/.exec(ports)?.[1] ?? '').split(',').map(Number)]);
  });
  it('routing costs', () => {
    const routing = row('Routing');
    expect(c.COST_STEP).toBe(num(routing, /Cost = (\d+) per cell/));
    expect(c.COST_TURN).toBe(num(routing, /\+ (\d+) per turn/));
    expect(c.COST_BRIDGE).toBe(num(routing, /\+ (\d+) per bridge cell/));
    expect(c.ROUTE_EXPANSION_CAP).toBe(num(routing, /`ROUTE_EXPANSION_CAP` = (\d+)/));
  });
  it('rating', () => {
    const par = row('Par and score');
    expect(c.RATING_GOOD_FACTOR).toBe(num(par, /par x ([\d.]+) =/));
    for (const word of Object.values(c.RATING_WORDS)) expect(par).toContain(`"${word}"`);
  });
});

describe('decoy values', () => {
  it('the beat, the glow alpha and the glow radius equal the rows of game-design.md', () => {
    expect(c.DECOY_BEAT_MS).toBe(num(row('LANTERN_BEAT_MS').split('|')[2] ?? '', /^\s*(\d+)/));
    expect(c.DECOY_GLOW_ALPHA).toBe(num(row('Lantern glow'), /`LANTERN_GLOW_ALPHA` = ([\d.]+)/));
    expect(c.DECOY_GLOW_RADIUS_TILES).toBe(num(row('Lantern glow'), /`LANTERN_GLOW_RADIUS_TILES` = (\d+)/));
  });
  it('the beat equals the existing replay delay', () => expect(c.DECOY_BEAT_MS).toBe(c.REPLAY_DELAY_MS));
});

describe('detection coverage values', () => {
  it('INVISIBLE_CORRIDOR_ALPHA and UNLOGGED_MARKER_ALPHA equal the rows of game-design.md', () => {
    expect(c.INVISIBLE_CORRIDOR_ALPHA).toBe(num(row('INVISIBLE_CORRIDOR_ALPHA').split('|')[2] ?? '', /([\d.]+)\./));
    expect(c.UNLOGGED_MARKER_ALPHA).toBe(num(row('UNLOGGED_MARKER_ALPHA').split('|')[2] ?? '', /([\d.]+) \(/));
  });
});
