// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { houseInput } from '../testing/helpers';
import { keysFor } from '../model/keys';
import { buildMaze } from '../model/layout';
import { newRun } from '../model/run';
import { scoreOf } from '../model/score';
import type { Maze } from '../model/types';
import { Hud } from './Hud';
import { BridgePanel } from './Panels';
import { closesText } from './plural';

afterEach(cleanup);
const asylum = buildMaze(houseInput('asylum'));
/** The text a sighted player reads (the screen-reader copy of each tip is left out). */
function visibleText(el: HTMLElement): string {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.sr-only').forEach((n) => n.remove());
  return copy.textContent ?? '';
}
const hud = (maze: Maze) => render(<Hud maze={maze} run={newRun()} keys={keysFor(maze, newRun())} score={scoreOf(maze, newRun())} fixNumbers={null} fixProblem={null} onRun={() => undefined} />);

describe('count labels use the right plural', () => {
  it('rooms, bridges and links not shown', () => {
    hud({ ...asylum, hiddenRooms: 1, hiddenBridges: 1, tunnels: 1 });
    expect(visibleText(screen.getByTestId('hud-hidden'))).toBe('1 room not shown. 1 bridge not shown. 1 link drawn as a tunnel.');
    cleanup();
    hud({ ...asylum, hiddenRooms: 3, hiddenBridges: 2, tunnels: 2 });
    expect(visibleText(screen.getByTestId('hud-hidden'))).toBe('3 rooms not shown. 2 bridges not shown. 2 links drawn as tunnels.');
    cleanup();
    hud({ ...asylum, hiddenRooms: 0, hiddenBridges: 0, tunnels: 0 });
    expect(visibleText(screen.getByTestId('hud-hidden'))).toBe('All rooms are shown.');
  });
  it('the choke point label counts paths', () => {
    expect(closesText(1, 1)).toBe('closes 1 of 1 path');
    expect(closesText(1, 2)).toBe('closes 1 of 2 paths');
    expect(closesText(2, 3)).toBe('closes 2 of 3 paths');
    const corridor = [...asylum.corridors.values()].find((c) => c.choke !== null)!;
    render(<BridgePanel corridor={{ ...corridor, choke: { ...corridor.choke!, closes: 1, of: 1 } }} onFix={() => undefined} />);
    expect(screen.getByTestId('bridge-panel').textContent).toContain('closes 1 of 1 path');
    expect(screen.getByTestId('bridge-panel').textContent).not.toContain('1 of 1 paths');
  });
});

describe('no count label bypasses the plural helper', () => {
  const here = path.resolve(__dirname, '..');
  const files = ['ui', 'render'].flatMap((d) => readdirSync(path.join(here, d)).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f)).map((f) => path.join(here, d, f)));
  // A number interpolated into a plain-noun plural: `${n} rooms`, `{n} bridges`.
  const BAD = /(\$\{[^}]+\}|\{[a-zA-Z_.()[\]]+\})\s+(rooms|bridges|paths|keys|links|steps|jewels|points)\b(?!=)/;
  it('finds no hard-coded plural after a number', () => {
    const offenders: string[] = [];
    for (const file of files) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (line.trim().startsWith('//') || line.trim().startsWith('*')) return;
        if (BAD.test(line)) offenders.push(`${path.relative(here, file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
