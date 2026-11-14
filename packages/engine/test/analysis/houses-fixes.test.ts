import { describe, expect, it } from 'vitest';
import { bfsFrom, listCrownJewels, type SecurityGraph } from '../../src/index';
import { listHouses, readKeyText, scanHouse } from '../../scripts/house-answers';

interface KeyEdge {
  from: string;
  to: string;
  kind: string;
  closesPaths: string[];
  fixCost: number;
  fix: string;
}
interface Key {
  chokePoints: KeyEdge[];
  minimalFixSet: KeyEdge[];
}

const readKey = (house: string): Key => JSON.parse(readKeyText(house)) as Key;

/** The fields compared with the answer key (the `fix` text belongs to the remediation spec). */
const chokeFields = (e: { from: string; to: string; kind: string; closesPaths: readonly string[]; fixCost: number }) => ({
  edge: `${e.from} > ${e.to} (${e.kind})`,
  closesPaths: [...e.closesPaths],
  fixCost: e.fixCost,
});
const fixSetFields = (e: { from: string; to: string; kind: string; fixCost: number }) => ({ edge: `${e.from} > ${e.to} (${e.kind})`, fixCost: e.fixCost });

/** BFS on the FULL graph without the removed pairs: which jewels can the internet still reach? */
function reachableJewels(graph: SecurityGraph, removed: ReadonlyArray<{ from: string; to: string }>, pins: readonly string[]): string[] {
  const drop = new Set(removed.map((s) => `${s.from}>${s.to}`));
  const cut: SecurityGraph = { ...graph, edges: graph.edges.filter((e) => !drop.has(`${e.from}>${e.to}`)) };
  const reached = bfsFrom(cut, 'internet').distances;
  return listCrownJewels(graph, pins).filter((j) => reached.has(j));
}

const houses = listHouses();

describe('haunted house answer keys: choke points and minimal fix set', () => {
  it('discovers the three houses by listing the directory', () => {
    expect(houses).toEqual(expect.arrayContaining(['manor', 'asylum', 'possessed-lab']));
  });

  for (const house of houses) {
    describe(house, () => {
      const result = scanHouse(house);
      const key = readKey(house);

      it('chokePoints (edges that pass the listing rule) equal the key, in order', () => {
        expect(result.chokePoints.edges.map(chokeFields)).toEqual(key.chokePoints.map(chokeFields));
      });

      it('minimalFixSet equals the key, in order', () => {
        expect(result.minimalFixSet.steps.map(fixSetFields)).toEqual(key.minimalFixSet.map(fixSetFields));
        expect(result.minimalFixSet.cost).toBe(key.minimalFixSet.reduce((sum, e) => sum + e.fixCost, 0));
        expect(result.minimalFixSet.flow).toBe(result.minimalFixSet.cost);
      });

      it('the fix set leaves no route from the internet to any crown jewel (BFS on the full graph)', () => {
        expect(reachableJewels(result.graph, result.minimalFixSet.steps, result.crownJewelPins)).toEqual([]);
        // and it is needed: before removal the internet does reach a jewel
        expect(reachableJewels(result.graph, [], result.crownJewelPins).length).toBeGreaterThan(0);
      });

      it('totalPaths is the number of attack paths and every entry counts against it', () => {
        expect(result.chokePoints.totalPaths).toBe(result.attackPaths.length);
        for (const e of result.chokePoints.edges) {
          expect(e.of).toBe(result.attackPaths.length);
          expect(e.closes).toBe(e.closesPaths.length);
          expect(e.label).toBe(`closes ${e.closes} of ${e.of} paths`);
        }
      });

      it('lists at most 5 node choke points', () => {
        expect(result.chokePoints.nodes.length).toBeLessThanOrEqual(5);
      });
    });
  }

  it('the Manor lists all three edges of its single path', () => {
    const manor = scanHouse('manor');
    expect(manor.attackPaths).toHaveLength(1);
    expect(manor.chokePoints.edges).toHaveLength(3);
  });

  it('the Asylum lists the five edges that close both of its paths', () => {
    const asylum = scanHouse('asylum');
    expect(asylum.attackPaths).toHaveLength(2);
    expect(asylum.chokePoints.edges).toHaveLength(5);
    expect(asylum.chokePoints.edges.every((e) => e.closes === 2)).toBe(true);
    expect(asylum.minimalFixSet.steps).toHaveLength(1);
  });

  it('the Possessed Lab has no single edge that closes every path, and a fix set of three', () => {
    const lab = scanHouse('possessed-lab');
    expect(lab.chokePoints.edges.every((e) => e.closes < lab.attackPaths.length)).toBe(true);
    expect(lab.minimalFixSet.steps).toHaveLength(3);
    expect(lab.minimalFixSet.cost).toBe(5);
  });
});
