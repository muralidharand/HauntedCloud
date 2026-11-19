import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { diffScans, edgeSet, pathSeverity, scan, shouldFail, type FailOn, type ChangeReport } from '../../src/index';
import { chain, HOUSES, loadHouseScan, scanChain, type ChainOptions } from './helpers';

const options = fc.record({
  doors: fc.subarray(['a', 'b', 'c'], { minLength: 1 }),
  extraDoor: fc.boolean(),
  runsAs: fc.boolean(),
  reads: fc.boolean(),
  detached: fc.boolean(),
  sensitive: fc.boolean(),
}) as fc.Arbitrary<ChainOptions>;
const k = fc.integer({ min: 1, max: 5 });

const EMPTY = { newEntryPoints: 0, closedEntryPoints: 0, newPaths: 0, closedPaths: 0, newlyReachableJewels: 0, silencedSteps: 0, restoredSteps: 0 };
const RUNS = { numRuns: 60 };

describe('diffScans properties', () => {
  it.each(HOUSES)('diff(x, x) is empty for %s', (house) => {
    const s = loadHouseScan(house).scan;
    const r = diffScans(s, s);
    expect(r.counts).toEqual(EMPTY);
    expect(r.addedEdges).toEqual([]);
    expect(r.removedEdges).toEqual([]);
    expect(r.keptPathCount).toBe(s.attackPaths.length);
  });

  it('diff(x, x) is empty for generated graphs', () => {
    fc.assert(
      fc.property(options, k, (o, kk) => {
        const s = scanChain(o, [], kk);
        expect(diffScans(s, s).counts).toEqual(EMPTY);
      }),
      RUNS,
    );
  });

  it('the step rule decides new and closed, whatever the top-k lists contain', () => {
    fc.assert(
      fc.property(options, options, k, k, (a, b, ka, kb) => {
        const base = scanChain(a, [], ka);
        const head = scanChain(b, [], kb);
        const r = diffScans(base, head);
        const be = edgeSet(base.graph);
        const he = edgeSet(head.graph);
        const stepsIn = (p: { nodes: string[]; edgeKinds: string[] }, set: Set<string>): boolean =>
          p.edgeKinds.every((kind, i) => set.has(`${p.nodes[i]}|${kind}|${p.nodes[i + 1]}`));
        const newKeys = head.attackPaths.filter((p) => !stepsIn(p, be)).map((p) => p.nodes.join('>')).sort();
        const closedKeys = base.attackPaths.filter((p) => !stepsIn(p, he)).map((p) => p.nodes.join('>')).sort();
        expect(r.newPaths.map((p) => p.key).sort()).toEqual(newKeys);
        expect(r.closedPaths.map((p) => p.key).sort()).toEqual(closedKeys);
        // a path with every step in both graphs is in neither list
        const reported = new Set([...r.newPaths, ...r.closedPaths].map((p) => p.key));
        for (const p of [...head.attackPaths, ...base.attackPaths]) {
          if (stepsIn(p, be) && stepsIn(p, he)) expect(reported.has(p.nodes.join('>'))).toBe(false);
        }
      }),
      RUNS,
    );
  });

  it('is symmetric: closed(a, b) and new(b, a) name the same paths; entry points and jewels swap', () => {
    fc.assert(
      fc.property(options, options, (a, b) => {
        const x = scanChain(a);
        const y = scanChain(b);
        const ab = diffScans(x, y);
        const ba = diffScans(y, x);
        expect(ab.closedPaths.map((p) => p.key)).toEqual(ba.newPaths.map((p) => p.key));
        expect(ab.newPaths.map((p) => p.key)).toEqual(ba.closedPaths.map((p) => p.key));
        expect(ab.newEntryPoints).toEqual(ba.closedEntryPoints);
        expect(ab.newlyReachableJewels).toEqual(ba.noLongerReachableJewels);
        expect(ab.addedEdges).toEqual(ba.removedEdges);
      }),
      RUNS,
    );
  });

  it('is deterministic under shuffled resource order', () => {
    fc.assert(
      fc.property(options, options, fc.array(fc.nat(), { minLength: 20, maxLength: 20 }), (a, b, noise) => {
        const shuffled = (o: ChainOptions): ReturnType<typeof scan> => {
          const rs = chain(o).map((r, i) => ({ r, w: noise[i % noise.length] as number }));
          return scan({ resources: rs.sort((p, q) => p.w - q.w).map((p) => p.r) });
        };
        const plain = diffScans(scanChain(a), scanChain(b));
        const mixed = diffScans(shuffled(a), shuffled(b));
        expect(mixed).toEqual(plain);
      }),
      RUNS,
    );
  });
});

describe('severity and fail properties', () => {
  const graphs = [...HOUSES.map((h) => loadHouseScan(h).scan), scanChain({ extraDoor: true, doors: ['a', 'b'] })];

  it('pathSeverity is critical exactly when every step is certain', () => {
    for (const s of graphs) {
      for (const p of s.attackPaths) {
        expect(pathSeverity(p) === 'critical').toBe(p.steps.every((st) => st.confidence === 'certain'));
        expect(p.confidence === 'certain').toBe(p.steps.every((st) => st.confidence === 'certain'));
      }
    }
  });

  it('severity ignores the risk score', () => {
    fc.assert(fc.property(fc.constantFrom<'certain' | 'conditional'>('certain', 'conditional'), fc.integer({ min: 0, max: 100 }), (confidence, score) => {
      expect(pathSeverity({ confidence, risk: { score } } as never)).toBe(confidence === 'certain' ? 'critical' : 'high');
    }));
  });

  it('shouldFail is monotone in min-risk and high implies critical or a conditional counted path', () => {
    const reports: ChangeReport[] = [];
    for (const house of HOUSES) {
      const s = loadHouseScan(house).scan;
      reports.push(diffScans(scanChain(), s), diffScans(s, s));
    }
    reports.push(diffScans(scanChain(), scanChain({ extraDoor: true })));
    const modes: FailOn[] = ['new-path', 'critical', 'high', 'never'];
    fc.assert(
      fc.property(fc.constantFrom(...reports), fc.constantFrom(...modes), fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 100 }), (report, mode, m1, m2) => {
        const [lo, hi] = m1 <= m2 ? [m1, m2] : [m2, m1];
        const input = { kind: 'diff', report } as const;
        if (shouldFail(mode, input, hi)) expect(shouldFail(mode, input, lo)).toBe(true);
        expect(shouldFail('never', input, lo)).toBe(false);
        if (shouldFail('high', input, lo)) {
          const counted = report.newPaths.filter((p) => p.path.risk.score >= lo);
          expect(shouldFail('critical', input, lo) || counted.some((p) => p.severity === 'high')).toBe(true);
        }
        if (shouldFail('critical', input, lo)) expect(shouldFail('high', input, lo)).toBe(true);
      }),
      RUNS,
    );
  });
});
