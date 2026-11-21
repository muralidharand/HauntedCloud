import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { houseInput } from './testing/helpers';
import { buildMaze } from './model/layout';
import { newRun, step } from './model/run';
import type { Maze, Run, RunAction } from './model/types';
import { createFlashGate, reducedMotionStore, settleAll } from './render/motion';

// game-feel Requirement 1: the renderer work changes no game state. The same action script runs through the Model with and
// without the motion layer being used between the steps, on frozen inputs, and every state must be deep-equal.
const HOUSES = ['manor', 'asylum', 'possessed-lab'] as const;

function freeze<T>(value: T, seen = new Set<object>()): T {
  if (typeof value !== 'object' || value === null || seen.has(value) || ArrayBuffer.isView(value)) return value;
  seen.add(value);
  if (value instanceof Map) for (const v of value.values()) freeze(v, seen);
  else if (value instanceof Set) for (const v of value.values()) freeze(v, seen);
  else for (const v of Object.values(value)) freeze(v, seen);
  return Object.freeze(value);
}

function script(maze: Maze): RunAction[] {
  const nodes = (maze.topPath?.nodes ?? []).filter((n) => n !== 'internet');
  const first = nodes[0] ?? maze.entryPoints[0];
  if (first === undefined) return [{ type: 'restart' }];
  const unreachable = [...maze.rooms.keys()].find((id) => id !== first && !nodes.includes(id)) ?? first;
  return [
    { type: 'choose-entry', room: first },
    { type: 'move', room: unreachable }, // usually a refused move
    ...nodes.slice(1).map((room): RunAction => ({ type: 'move', room })),
    { type: 'undo' },
    { type: 'toggle-blast', room: first },
    { type: 'toggle-blast', room: null },
    { type: 'replay-start' },
    { type: 'replay-next' },
    { type: 'replay-next' },
    { type: 'replay-stop' },
    { type: 'restart' },
  ];
}

function play(maze: Maze, between: () => void): string[] {
  const states: string[] = [];
  let run: Run = freeze(newRun());
  for (const action of script(maze)) {
    between();
    run = freeze(step(maze, run, action));
    states.push(JSON.stringify(run));
  }
  return states;
}

describe('the motion layer leaves the Model unchanged', () => {
  for (const house of HOUSES) {
    it(`${house}: every state of the script is identical with and without motion activity between steps`, () => {
      const maze = freeze(buildMaze(houseInput(house)));
      const plain = play(maze, () => undefined);
      const gate = createFlashGate(() => 0);
      const busy = play(maze, () => {
        gate.request();
        reducedMotionStore.setToggle(true);
        settleAll();
        reducedMotionStore.setToggle(false);
      });
      expect(busy).toEqual(plain);
      expect(plain.length).toBeGreaterThan(5);
    });
  }
});

describe('structure guards', () => {
  const root = path.resolve(__dirname);
  const modelFiles = readdirSync(path.join(root, 'model')).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  it('model/ imports nothing from render/, ui/, Phaser or React', () => {
    for (const file of modelFiles) {
      const text = readFileSync(path.join(root, 'model', file), 'utf8');
      expect(text, file).not.toMatch(/from ['"](\.\.\/(render|ui)|phaser|react)/);
    }
  });
  it('the feature changed nothing in packages/engine/src or the Model rules', () => {
    let changed: string[];
    try {
      const out = execFileSync('git', ['diff', '--name-only', 'c44afb3~1', 'HEAD', '--', 'packages/engine/src', 'apps/web/src/game/model'], { cwd: path.resolve(root, '../../../..'), encoding: 'utf8' });
      changed = out.split('\n').filter((l) => l.trim() !== '' && !l.endsWith('.test.ts'));
    } catch {
      return; // no git history here (a source archive): nothing to compare
    }
    expect(changed).toEqual([]);
  });
});
