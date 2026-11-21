import { describe, expect, it } from 'vitest';
import { stepKey, type ChokeStep } from '@hauntedcloud/engine';
import { houseInput } from '../testing/helpers';
import { buildMaze } from '../model/layout';
import { sealTarget } from './seal';

const step = (from: string, to: string, fixCost: number, closes: number, closesPaths: string[]): ChokeStep =>
  ({ from, to, kind: 'assume', kinds: ['assume'], edgeIds: [`${from}|${to}`], fixCost, closes, closesPaths, of: 3, label: '', rule: 'FC-4', fix: 'x', reason: 'y', evidence: { file: 'a.tf', line: 1, statement: 's' } }) as unknown as ChokeStep;
const mazeWith = (edges: ChokeStep[], topId: string | null = 'P1', phase: 'before' | 'after-fix' = 'before') =>
  ({ topPath: topId === null ? null : { id: topId }, corridors: new Map(edges.map((e) => [stepKey(e), { choke: e }])), phase }) as unknown as Parameters<typeof sealTarget>[0];

describe('sealTarget', () => {
  it('takes the lowest fix cost among the steps that close the top path', () => {
    const cheap = step('a', 'b', 1, 1, ['P1']);
    const dear = step('a', 'c', 3, 3, ['P1', 'P2', 'P3']);
    expect(sealTarget(mazeWith([dear, cheap]))).toBe(cheap);
  });
  it('ignores steps that do not close the top path', () => {
    const other = step('x', 'y', 1, 2, ['P2', 'P3']);
    const mine = step('a', 'b', 4, 1, ['P1']);
    expect(sealTarget(mazeWith([other, mine]))).toBe(mine);
  });
  it('breaks a cost tie by the most paths closed, then by the step key', () => {
    const one = step('a', 'b', 2, 1, ['P1']);
    const two = step('a', 'c', 2, 2, ['P1', 'P2']);
    expect(sealTarget(mazeWith([one, two]))).toBe(two);
    const left = step('a', 'b', 2, 2, ['P1', 'P2']);
    const right = step('a', 'c', 2, 2, ['P1', 'P3']);
    expect(sealTarget(mazeWith([right, left]))).toBe(left);
    expect(stepKey(left) < stepKey(right)).toBe(true);
  });
  it('is null with no top path, no closing step, or after a fix', () => {
    expect(sealTarget(mazeWith([], 'P1'))).toBeNull();
    expect(sealTarget(mazeWith([step('a', 'b', 1, 1, ['P2'])]))).toBeNull();
    expect(sealTarget(mazeWith([step('a', 'b', 1, 1, ['P1'])], null))).toBeNull();
    expect(sealTarget(mazeWith([step('a', 'b', 1, 1, ['P1'])], 'P1', 'after-fix'))).toBeNull();
  });
  it('does not depend on the order of the list', () => {
    const list = [step('a', 'b', 2, 1, ['P1']), step('a', 'c', 2, 2, ['P1', 'P2']), step('a', 'd', 1, 1, ['P1'])];
    const expected = sealTarget(mazeWith(list));
    expect(sealTarget(mazeWith([...list].reverse()))).toBe(expected);
  });
  for (const house of ['manor', 'asylum', 'possessed-lab'] as const) {
    it(`${house}: the chosen step closes the top path and no cheaper step does`, () => {
      const maze = buildMaze(houseInput(house));
      const target = sealTarget(maze);
      const topId = maze.topPath?.id;
      const closing = [...maze.corridors.values()].flatMap((c) => (c.choke !== null && topId !== undefined && c.choke.closesPaths.includes(topId) ? [c.choke] : []));
      if (target === null) {
        expect(closing).toEqual([]);
        return;
      }
      expect(target.closesPaths).toContain(topId);
      for (const e of closing) expect(e.fixCost).toBeGreaterThanOrEqual(target.fixCost);
    });
  }
});
