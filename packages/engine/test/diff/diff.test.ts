import { describe, expect, it } from 'vitest';
import {
  ChangeReportSchema,
  diffScans,
  isClosedPath,
  isNewPath,
  edgeSet,
  pathSeverity,
  severityRank,
  shouldFail,
  countedPaths,
  hiddenText,
  filterByMinRisk,
  edgeKey,
  type AnalyzedScanResult,
} from '../../src/index';
import { scanChain } from './helpers';

const keys = (r: { newPaths: { key: string }[] }): string[] => r.newPaths.map((p) => p.key);

describe('severity', () => {
  it('is critical for certain paths and high for conditional ones', () => {
    expect(pathSeverity({ confidence: 'certain' })).toBe('critical');
    expect(pathSeverity({ confidence: 'conditional' })).toBe('high');
    expect(severityRank('critical')).toBeLessThan(severityRank('high'));
  });
});

describe('diffScans on small graphs', () => {
  const base = scanChain();

  it('reports no change for the same scan', () => {
    const r = diffScans(base, base);
    expect(ChangeReportSchema.safeParse(r).success).toBe(true);
    expect(r.counts).toEqual({ newEntryPoints: 0, closedEntryPoints: 0, newPaths: 0, closedPaths: 0, newlyReachableJewels: 0, silencedSteps: 0, restoredSteps: 0 });
    expect(r.keptPathCount).toBe(base.attackPaths.length);
  });

  it('reports a new entry point and a new path', () => {
    const head = scanChain({ extraDoor: true });
    const r = diffScans(base, head);
    expect(r.newEntryPoints).toEqual(['compute:aws_instance.lone']);
    expect(keys(r)).toEqual(['internet>compute:aws_instance.lone>identity:aws_iam_role.web>data:aws_s3_bucket.customers']);
    expect(r.closedPaths).toEqual([]);
    expect(r.newPaths[0]?.newSteps).toEqual([0, 1]);
    expect(r.newPaths[0]?.severity).toBe('critical');
    expect(r.newlyReachableJewels).toEqual([]);
    expect(r.keptPathCount).toBe(1);
  });

  it('reports a closed path', () => {
    const r = diffScans(base, scanChain({ reads: false }));
    expect(r.closedPaths.map((p) => p.key)).toEqual(base.attackPaths.map((p) => p.nodes.join('>')));
    expect(r.newPaths).toEqual([]);
    expect(r.noLongerReachableJewels).toEqual(['data:aws_s3_bucket.customers']);
    expect(r.removedEdges).toContain('identity:aws_iam_role.web|read|data:aws_s3_bucket.customers');
  });

  it('reports a newly reachable jewel when the bucket becomes sensitive', () => {
    const r = diffScans(scanChain({ sensitive: false }), base);
    expect(r.newlyReachableJewels).toEqual(['data:aws_s3_bucket.customers']);
    expect(r.newPaths).toEqual([]);
    expect(shouldFail('new-path', { kind: 'diff', report: r })).toBe(true);
  });

  it('reports a jewel no longer reachable', () => {
    const r = diffScans(base, scanChain({ detached: true }));
    expect(r.noLongerReachableJewels).toEqual(['data:aws_s3_bucket.customers']);
    expect(r.closedPaths).toHaveLength(1);
  });

  it('does not report a path that is listed only because of kPathsPerJewel', () => {
    const two = { doors: ['a', 'b'] };
    const narrow = scanChain(two, [], 1);
    const wide = scanChain(two, [], 5);
    expect(wide.attackPaths.length).toBeGreaterThan(narrow.attackPaths.length);
    const r = diffScans(narrow, wide);
    expect(r.newPaths).toEqual([]);
    expect(r.closedPaths).toEqual([]);
    const back = diffScans(wide, narrow, { kPathsPerJewel: 1 });
    expect(back.closedPaths).toEqual([]);
    expect(back.kPathsPerJewel).toBe(1);
  });

  it('applies the step rule directly', () => {
    const wide = scanChain({ doors: ['a', 'b'] });
    const be = edgeSet(wide.graph);
    for (const p of wide.attackPaths) {
      expect(isNewPath(p, be)).toBe(false);
      expect(isClosedPath(p, be)).toBe(false);
    }
    expect(isNewPath(wide.attackPaths[0] as never, edgeSet(base.graph))).toBe(true);
  });

  it('reports a rerouted step (kind change) as one closed and one new path', () => {
    // Same node sequence, different primary kind: rewrite the head edge kind in a copy of the scan.
    const head = structuredClone(base) as AnalyzedScanResult;
    const path = head.attackPaths[0];
    const edge = head.graph.edges.find((e) => e.from === 'identity:aws_iam_role.web');
    if (path === undefined || edge === undefined) throw new Error('fixture');
    edge.kind = 'write';
    path.edgeKinds[path.edgeKinds.length - 1] = 'write';
    const r = diffScans(base, head);
    expect(r.newPaths.map((p) => p.key)).toEqual(r.closedPaths.map((p) => p.key));
    expect(r.newPaths).toHaveLength(1);
  });

  const withLogged = (scan: AnalyzedScanResult, logged: boolean | null): AnalyzedScanResult => {
    const c = structuredClone(scan) as AnalyzedScanResult;
    const e = c.graph.edges.find((x) => x.kind === 'read');
    if (e === undefined) throw new Error('fixture');
    e.logged = logged;
    return c;
  };

  it('reports a silenced step and a restored step', () => {
    const logged = withLogged(base, true);
    const silent = withLogged(base, false);
    const down = diffScans(logged, silent);
    expect(down.silencedSteps.map((s) => s.key)).toEqual(['identity:aws_iam_role.web|read|data:aws_s3_bucket.customers']);
    expect(down.silencedSteps[0]?.paths).toHaveLength(1);
    expect(down.restoredSteps).toEqual([]);
    const up = diffScans(silent, logged);
    expect(up.restoredSteps).toHaveLength(1);
    expect(up.silencedSteps).toEqual([]);
    // unknown to false is not a detection change
    expect(diffScans(withLogged(base, null), silent).counts.silencedSteps).toBe(0);
  });

  it('reports broken required access', () => {
    const ra = [{ from: 'compute:aws_instance.web', to: 'identity:aws_iam_role.web', kind: 'runs-as' as const }];
    const withAccess = scanChain({}, ra);
    const r = diffScans(withAccess, scanChain({ runsAs: false }, ra));
    expect(r.requiredAccessChanged).toEqual(ra);
  });

  it('sorts new paths by risk then key and does not mutate its inputs', () => {
    const head = scanChain({ extraDoor: true, doors: ['a', 'b'] });
    const before = JSON.stringify([base, head]);
    const r = diffScans(base, head);
    expect(JSON.stringify([base, head])).toBe(before);
    const scores = r.newPaths.map((p) => p.path.risk.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it('evidence lists the steps with a known line', () => {
    const r = diffScans(base, scanChain({ extraDoor: true }));
    const ev = r.newPaths[0]?.evidence ?? [];
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.every((e) => e.line >= 1)).toBe(true);
  });
});

describe('fail evaluation and min-risk', () => {
  const head = scanChain({ extraDoor: true });
  const report = diffScans(scanChain(), head);

  it('never never fails; new-path fails on a new path', () => {
    expect(shouldFail('never', { kind: 'diff', report })).toBe(false);
    expect(shouldFail('new-path', { kind: 'diff', report })).toBe(true);
    expect(shouldFail('new-path', { kind: 'diff', report: diffScans(head, head) })).toBe(false);
  });

  it('critical and high count the new paths of a diff and every path of a scan', () => {
    expect(shouldFail('critical', { kind: 'diff', report })).toBe(true);
    expect(shouldFail('high', { kind: 'scan', scan: head })).toBe(true);
    expect(shouldFail('critical', { kind: 'scan', scan: scanChain({ reads: false }) })).toBe(false);
    expect(countedPaths({ kind: 'scan', scan: head })).toHaveLength(head.attackPaths.length);
  });

  it('min-risk hides low paths from the count and never turns a pass into a fail', () => {
    const score = report.newPaths[0]?.path.risk.score ?? 0;
    expect(shouldFail('critical', { kind: 'diff', report }, score)).toBe(true);
    expect(shouldFail('critical', { kind: 'diff', report }, score + 1)).toBe(false);
    expect(shouldFail('new-path', { kind: 'diff', report }, score + 1)).toBe(false);
  });

  it('filterByMinRisk and hiddenText', () => {
    const r = filterByMinRisk([{ risk: { score: 10 } }, { risk: { score: 50 } }], 40);
    expect(r.shown).toHaveLength(1);
    expect(r.hidden).toHaveLength(1);
    expect(filterByMinRisk([{ risk: { score: 10 } }], undefined).hidden).toEqual([]);
    expect(hiddenText(1, 40)).toBe('1 path below risk 40 not shown');
    expect(hiddenText(3, 40)).toBe('3 paths below risk 40 not shown');
    expect(hiddenText(0, 40)).toBe('');
  });
});

describe('edge key convention', () => {
  it('step keys match graph edge keys', () => {
    const s = scanChain();
    const set = edgeSet(s.graph);
    expect(set.has(edgeKey(s.graph.edges[0] as never))).toBe(true);
  });
});
