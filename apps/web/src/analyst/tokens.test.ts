import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BLAST_OPACITY, colors, decoyNodeStyle, REMOVED_EDGE_OPACITY, nodeTypeStyles, NODE_TYPES, tailwindColors, UNLOGGED_EDGE_STYLE } from './tokens';

const steering = readFileSync(fileURLToPath(new URL('../../../../.kiro/steering/game-design.md', import.meta.url)), 'utf8');

/** Rows of the first markdown table that follows `heading`, with backticks removed. */
function tableAfter(heading: string): string[][] {
  const start = steering.indexOf(heading);
  if (start < 0) throw new Error(`heading not found: ${heading}`);
  const rows: string[][] = [];
  let inTable = false;
  for (const line of steering.slice(start).split('\n').slice(1)) {
    if (line.trim().startsWith('|')) {
      inTable = true;
      const cells = line.split('|').slice(1, -1).map((c) => c.trim().replace(/`/g, ''));
      if (!cells.every((c) => /^-+$/.test(c))) rows.push(cells);
    } else if (inTable) break;
  }
  return rows.slice(1); // drop the header row
}

describe('tokens.ts equals game-design.md', () => {
  it('colour tokens', () => {
    const table = Object.fromEntries(tableAfter('## Color tokens').map(([token, value]) => [token, value]));
    expect(Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, v.toUpperCase()]))).toEqual(
      Object.fromEntries(Object.entries(table).map(([k, v]) => [k, (v as string).toUpperCase()])),
    );
  });

  it('the blast radius opacities are the ones written under the colour table', () => {
    const line = steering.split('\n').find((l) => l.startsWith('Blast radius highlight by hop'));
    expect(line).toBeDefined();
    const found = [...(line as string).matchAll(/([0-9.]+) \(hop (\d)/g)].map((m) => [Number(m[2]), Number(m[1])]);
    expect(Object.fromEntries(found)).toEqual(BLAST_OPACITY);
  });

  it('the opacity of an edge removed by an approved fix is the one written in game-design.md', () => {
    const line = steering.split('\n').find((l) => l.startsWith('Removed edges after an approved fix'));
    expect(line).toBeDefined();
    expect(Number(/opacity ([0-9.]+)/.exec(line as string)?.[1])).toBe(REMOVED_EDGE_OPACITY);
  });
  it('the style of an unlogged edge is the one written in game-design.md', () => {
    const text = steering.replace(/\r\n/g, '\n');
    expect(text).toContain('DOTTED (line style ' + '`' + UNLOGGED_EDGE_STYLE.lineStyle + '`, ' + UNLOGGED_EDGE_STYLE.width + ' px, `UNLOGGED_EDGE_STYLE`');
  });
  it('node type styles', () => {
    const rows = tableAfter('### Node type styles');
    expect(rows.map((r) => r[0])).toEqual([...NODE_TYPES]);
    for (const [type, token, fill, shape] of rows) {
      const style = nodeTypeStyles[type as keyof typeof nodeTypeStyles];
      expect(style.token).toBe(token);
      expect(style.fill.toUpperCase()).toBe((fill as string).toUpperCase());
      expect(style.shape).toBe(shape);
    }
  });

  it('the decoy node style is the one written in game-design.md', () => {
    const rows = tableAfter('Decoy node style');
    expect(rows).toHaveLength(1);
    const [, token, fill, shape] = rows[0] as string[];
    expect(decoyNodeStyle.token).toBe(token);
    expect(decoyNodeStyle.fill.toUpperCase()).toBe((fill as string).toUpperCase());
    expect(decoyNodeStyle.shape).toBe(shape);
    expect(tailwindColors()[decoyNodeStyle.token]).toBe(decoyNodeStyle.fill);
  });

  it('tailwind gets every colour and node token', () => {
    const tw = tailwindColors();
    for (const key of Object.keys(colors)) expect(tw[key]).toBeDefined();
    for (const style of Object.values(nodeTypeStyles)) expect(tw[style.token]).toBe(style.fill);
  });
});
