import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { blastRadius } from '../../src/analysis/blast-radius';
import { decoyIds } from '../../src/analysis/basics';
import { proposeDecoys } from '../../src/decoys/propose';
import type { DecoySuggestion } from '../../src/decoys/suggestion-types';
import { hopDistances, pathDetection, type AnalyzedScanResult, type DecoyAlarmMap, type Edge } from '../../src/index';
import { applyOps, collectOps, validateFixes } from '../../src/remediation';
import { scanPatched } from '../../src/remediation/rescan';
import { contextFromRaw } from '../remediation/helpers';
import { decoyRaws, labScan } from '../decoys/helpers';
import { arbDecoyCaseSpec, buildDecoyCase, settleDecoy, type DecoyCase, type DecoyCaseSpec, type TrailVariant } from './plan-generators';

/**
 * Properties 23 to 28 of .kiro/steering/decoys.md (29 belongs to the optional bucket decoy). Each case is a hand-written
 * variation of a haunted house (trail, holder, name, extra secrets, impostors); no case comes from an engine output.
 * At least 100 runs each. The seed is printed; FC_SEED reruns it.
 */
const seed = process.env['FC_SEED'] === undefined ? Math.floor(Math.random() * 2 ** 31) : Number(process.env['FC_SEED']);
console.info(`decoys.properties seed ${seed}`);
const run = { numRuns: 100, seed };

interface Prepared {
  c: DecoyCase;
  s: DecoySuggestion;
  /** The patched scan of an accepted suggestion. */
  patched: AnalyzedScanResult | undefined;
}
const memo = new Map<string, Prepared>();
function prepare(spec: DecoyCaseSpec): Prepared {
  const key = JSON.stringify(spec);
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const c = buildDecoyCase(spec);
  const s = settleDecoy(c);
  const patched = s.status === 'ready' ? scanPatched(c.ctx, collectOps(s.plan.proposals)) : undefined;
  const out = { c, s, patched };
  memo.set(key, out);
  return out;
}
/** Run `check` on every accepted suggestion of a generated case (rejected cases are covered by property 26). */
const forAccepted = (check: (p: Prepared & { patched: AnalyzedScanResult }) => void) => () =>
  fc.assert(
    fc.property(arbDecoyCaseSpec, (spec) => {
      const p = prepare(spec);
      if (p.patched !== undefined) check(p as Prepared & { patched: AnalyzedScanResult });
    }),
    run,
  );

const resetLogged = <T>(value: T): T => JSON.parse(JSON.stringify(value).replace(/"logged":(true|false)/g, '"logged":null')) as T;
const edgeKey = (e: Pick<Edge, 'from' | 'kind' | 'to'>): string => `${e.from}|${e.kind}|${e.to}`;
const withoutLogged = (e: Edge): Omit<Edge, 'logged'> => {
  const { logged: _logged, ...rest } = e;
  void _logged;
  return rest;
};
const rank = (v: boolean | null): number => (v === true ? 2 : v === null ? 1 : 0);

describe('property 23: an accepted decoy never changes what is really reachable (decoys.md)', () => {
  it('real reachable nodes, reachable crown jewels, exposed sensitivity, blast radius and min cut are unchanged', () => {
    forAccepted(({ c, s, patched }) => {
      const before = c.ctx.scan;
      const decoys = decoyIds(patched.graph);
      expect(decoys.size, 'the patch adds a decoy').toBeGreaterThan(0);
      const real = (m: ReadonlyMap<string, number>) => [...m].filter(([n]) => !decoys.has(n)).sort(([a], [b]) => (a < b ? -1 : 1));
      expect(real(hopDistances(patched.graph))).toEqual(real(hopDistances(before.graph)));
      expect(patched.crownJewels.map((j) => j.node)).toEqual(before.crownJewels.map((j) => j.node));
      expect(patched.minimalFixSet.cost).toBe(before.minimalFixSet.cost);
      const a = blastRadius(before.graph, 'internet');
      const b = blastRadius(patched.graph, 'internet');
      expect(b.nodes.filter((n) => !decoys.has(n.node))).toEqual(a.nodes);
      expect(b.totalSensitivity).toBe(a.totalSensitivity);
      expect(b.crownJewels).toEqual(a.crownJewels);
      const v = validateFixes(c.ctx, s.plan).combined;
      expect(v.reachability.newlyReachable).toEqual([]);
      expect(v.reachability.jewelsClosed).toEqual([]);
      expect(v.reachability.jewelsAfter).toEqual(v.reachability.jewelsBefore);
      expect(v.exposedSensitivity.after).toBe(v.exposedSensitivity.before);
      expect(v.minCut.after).toBe(v.minCut.before);
      expect(v.flags).toEqual([]);
    })();
  });
});

describe('property 24: an accepted decoy never changes attack paths, choke points or the fix set', () => {
  it('they are deep-equal to the scan before (logged values excluded: a new trail may make real steps visible)', () => {
    forAccepted(({ c, patched }) => {
      const before = c.ctx.scan;
      expect(resetLogged(patched.attackPaths)).toEqual(resetLogged(before.attackPaths));
      expect(patched.chokePoints).toEqual(before.chokePoints);
      expect(patched.minimalFixSet).toEqual(before.minimalFixSet);
      expect(resetLogged(patched.entryPoints)).toEqual(resetLogged(before.entryPoints));
      expect(patched.crownJewels).toEqual(before.crownJewels);
    })();
  });
});

describe('property 25: an accepted decoy never changes a real edge', () => {
  it('only holder -> decoy is added, no edge leaves a decoy, no real edge is removed or changed, no logged is lowered', () => {
    forAccepted(({ c, s, patched }) => {
      const decoys = decoyIds(patched.graph);
      const before = new Map(c.ctx.scan.graph.edges.map((e) => [edgeKey(e), e]));
      const after = new Map(patched.graph.edges.map((e) => [edgeKey(e), e]));
      for (const [k, e] of before) {
        const now = after.get(k);
        expect(now, `real edge ${k} still exists`).toBeDefined();
        expect(withoutLogged(now as Edge), `real edge ${k} is unchanged`).toEqual(withoutLogged(e));
        expect(rank((now as Edge).logged), `logged of ${k} is not lowered`).toBeGreaterThanOrEqual(rank(e.logged));
      }
      const added = [...after].filter(([k]) => !before.has(k)).map(([, e]) => e);
      // Every added edge ends at the decoy; the holder's read is one of them. An identity that already reads every
      // secret (`*` on `*`) also gets an edge into the decoy: allows() decides, as for any edge (decoys.md, "Graph").
      for (const e of added) expect(decoys.has(e.to), `added edge ${edgeKey(e)} ends at a decoy`).toBe(true);
      expect(added.some((e) => e.from === s.holder && e.to === s.decoyNode && e.kind === 'read'), 'holder -> decoy read is added').toBe(true);
      for (const e of patched.graph.edges) expect(decoys.has(e.from), `no edge leaves a decoy (${edgeKey(e)})`).toBe(false);
      // No edge between two real resources is added or removed.
      const realPairs = (edges: readonly Edge[]) => edges.filter((e) => !decoys.has(e.from) && !decoys.has(e.to)).map(edgeKey).sort();
      expect(realPairs(patched.graph.edges)).toEqual(realPairs(c.ctx.scan.graph.edges));
      // The decoy is never a crown jewel, and the crown jewel set is unchanged.
      const jewels = patched.crownJewels.map((j) => j.node);
      for (const d of decoys) expect(jewels, `${d} is never a crown jewel`).not.toContain(d);
      expect(jewels).toEqual(c.ctx.scan.crownJewels.map((j) => j.node));
      // The set of real nodes reachable from internet is unchanged.
      const realReach = (m: ReadonlyMap<string, number>) => [...m.keys()].filter((n) => !decoys.has(n)).sort();
      expect(realReach(hopDistances(patched.graph))).toEqual(realReach(hopDistances(c.ctx.scan.graph)));
    })();
  });
});

const UNLOGGED: readonly TrailVariant[] = ['disabled', 'organization', 'other-region', 'write-only', 'classic-data-only', 'advanced-data-only'];

describe('property 26: an accepted decoy is recorded and wired; an unlogged trap is rejected', () => {
  it('accepted: touch step logged, detectedAtStep, alertWired and firstAlertedStep agree, in the proposal and in the re-scan', () => {
    forAccepted(({ s, patched }) => {
      expect(s.touchStep).not.toBeNull();
      expect(s.detectedAtStep).toBe(s.touchStep);
      expect(s.alertWired).toBe(true);
      expect(s.paths.length).toBeGreaterThan(0);
      for (const p of s.paths) {
        expect(p.loggedRoute.at(-1), `route ${p.key}: touch step`).toBe(true);
        expect(p.decoyRoute.length - 1).toBe(p.loggedRoute.length);
      }
      const d = patched.decoys.find((x) => x.node === s.decoyNode);
      expect(d, 'the re-scan lists the decoy').toBeDefined();
      expect(d?.logged.at(-1)).toBe(true);
      expect(d?.detectedAtStep).toBe(s.detectedAtStep);
      expect(d?.alertWired).toBe(true);
      expect(d?.firstAlertedStep).toBe(d?.detectedAtStep);
    })();
  });

  it('a trail that cannot record the read (disabled, organization, other Region, WriteOnly, no management events) never gives a ready proposal', () => {
    fc.assert(
      fc.property(arbDecoyCaseSpec, (spec) => {
        const { c, s } = prepare(spec);
        if (!UNLOGGED.includes(spec.trail) || !c.ctx.raw.some((r) => r.awsType === 'aws_cloudtrail')) return;
        expect(s.status, `${spec.house} ${spec.trail}`).not.toBe('ready');
        expect(s.detectedAtStep).toBeNull();
      }),
      run,
    );
  });

  it('whatever the case, a ready proposal always has a recorded touch step and a rejected or draft one carries no ops when rejected', () => {
    fc.assert(
      fc.property(arbDecoyCaseSpec, (spec) => {
        const { s } = prepare(spec);
        if (s.status === 'ready') expect(s.detectedAtStep).not.toBeNull();
        if (s.status === 'rejected') {
          expect(s.reason).toBeDefined();
          expect(s.plan.proposals[0]?.ops ?? []).toEqual([]);
          if (s.reason === 'unlogged-trap') expect(s.detectedAtStep).toBeNull();
        }
      }),
      run,
    );
  });
});

describe('property 27: a decoy is never a crown jewel; a tag never exempts; generation is pure and deterministic', () => {
  it('sensitivity 0, never a crown jewel or entry point, whatever its name', () => {
    forAccepted(({ s, patched }) => {
      const node = patched.graph.nodes.find((n) => n.id === s.decoyNode);
      expect(node?.decoy).toBe(true);
      expect(node?.sensitivity).toBe(0);
      expect(patched.crownJewels.map((j) => j.node)).not.toContain(s.decoyNode);
      expect(patched.entryPoints.map((e) => e.node)).not.toContain(s.decoyNode);
      for (const path of patched.attackPaths) expect(path.nodes).not.toContain(s.decoyNode);
    })();
  });

  it('a tagged resource that fails the shape check stays a normal node, in every case', () => {
    fc.assert(
      fc.property(arbDecoyCaseSpec, (spec) => {
        const { c } = prepare(spec);
        const graph = c.ctx.scan.graph;
        for (const id of ['secret:aws_secretsmanager_secret.impostor', 'data:aws_s3_bucket.impostor_bucket']) {
          const node = graph.nodes.find((n) => n.id === id);
          if (!spec.taggedImpostors) {
            expect(node).toBeUndefined();
            continue;
          }
          expect(node, id).toBeDefined();
          expect(node?.decoy, `${id} is not exempted by its tag`).not.toBe(true);
        }
        const impostorSecret = graph.nodes.find((n) => n.id === 'secret:aws_secretsmanager_secret.impostor');
        if (impostorSecret !== undefined) expect(impostorSecret.sensitivity).toBeGreaterThanOrEqual(0.9);
        expect(c.ctx.scan.decoys.map((d) => d.node)).not.toContain('secret:aws_secretsmanager_secret.impostor');
        // The houses carry no real decoy, so a tagged impostor never makes a route count as covered.
        expect(prepare(spec).s.reason).not.toBe('already-covered');
      }),
      run,
    );
  });

  it('is deterministic, never mutates its input, and a second pass on the patched model gives nothing for the covered step', () => {
    fc.assert(
      fc.property(arbDecoyCaseSpec, (spec) => {
        const { c, s } = prepare(spec);
        const rawBefore = JSON.stringify(c.ctx.raw);
        const again = settleDecoy(c);
        expect(again).toEqual(s);
        expect(JSON.stringify(c.ctx.raw)).toBe(rawBefore);
        if (s.status !== 'ready') return;
        const patchedRaw = applyOps(c.ctx.raw, collectOps(s.plan.proposals));
        expect(JSON.stringify(c.ctx.raw)).toBe(rawBefore);
        const ctx2 = contextFromRaw(patchedRaw, { mapOptions: c.ctx.mapOptions }, c.ctx.scanInput.requiredAccess ?? []);
        const second = proposeDecoys(ctx2, c.step)[0];
        expect(second?.status, 'no new ready suggestion for the covered step').toBe('rejected');
        expect(second?.reason).toBe('already-covered');
        expect(second?.plan.proposals[0]?.ops ?? []).toEqual([]);
      }),
      run,
    );
  });
});

const arbAlertOptions = fc.record({
  ruleState: fc.constantFrom('ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS', 'ENABLED', 'DISABLED'),
  eventNames: fc.constantFrom(['GetSecretValue', 'BatchGetSecretValue', 'DescribeSecret'], ['GetSecretValue'], ['PutSecretValue'], ['DescribeSecret']),
  secretIdFilter: fc.constantFrom(undefined, 'none' as const),
  topicPolicy: fc.constantFrom('ok', 'none', 'other-rule', 'any-rule-glob', 'unconditional'),
  target: fc.boolean(),
  holderPolicy: fc.boolean(),
  ruleName: fc.constantFrom(undefined, 'none' as const),
});

describe('property 28: firstAlertedStep bounds, basis and independence', () => {
  it('on decoys with a complete, partial or wrong alert route: null unless wired, equal to detectedAtStep when wired, within the route', () => {
    fc.assert(
      fc.property(arbAlertOptions, fc.constantFrom<TrailVariant>('keep', 'none', 'write-only', 'disabled', 'all'), (options, trail) => {
        const clean = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined));
        const edit = (raw: ReturnType<typeof decoyRaws>) => (trail === 'none' ? raw.filter((r) => r.awsType !== 'aws_cloudtrail') : trail === 'write-only' ? raw.map((r) => (r.awsType === 'aws_cloudtrail' ? { ...r, attributes: { ...r.attributes, event_selector: [{ read_write_type: 'WriteOnly', include_management_events: true }] } } : r)) : trail === 'disabled' ? raw.map((r) => (r.awsType === 'aws_cloudtrail' ? { ...r, attributes: { ...r.attributes, enable_logging: false } } : r)) : raw);
        const { result } = labScan(decoyRaws(clean), edit);
        const d = result.decoys[0];
        expect(d).toBeDefined();
        if (d === undefined) return;
        expect(d.firstAlertedStep).toBe(d.alertWired === true ? d.detectedAtStep : null);
        if (d.firstAlertedStep !== null) {
          expect(d.firstAlertedStep).toBeGreaterThanOrEqual(1);
          expect(d.firstAlertedStep).toBeLessThanOrEqual(d.logged.length);
          expect(d.logged[d.firstAlertedStep - 1], 'an alarm needs a recorded step').toBe(true);
        }
        // Real paths: no GuardDuty row in the houses, so nothing alerts; every value is within its path.
        for (const p of result.detection.paths) {
          expect(p.firstAlertedStep === null || (p.firstAlertedStep >= 1 && p.firstAlertedStep <= p.steps.length)).toBe(true);
          expect(p.firstAlertedStep).toBeNull();
          expect(p.firstAlertedBasis).toBeNull();
        }
      }),
      run,
    );
  });

  it('with the alarm map or without it, stealth, label, firstLoggedStep and every logged value are equal; alarm basis implies a logged decoy step', () => {
    forAccepted(({ patched }) => {
      const alarms: DecoyAlarmMap = new Map(patched.decoys.map((d) => [d.node, { alertWired: d.alertWired }]));
      const plain = pathDetection(patched.attackPaths, patched.detection.edges);
      const withAlarms = pathDetection(patched.attackPaths, patched.detection.edges, alarms);
      const decoys = decoyIds(patched.graph);
      expect(withAlarms.map((p) => [p.stealth, p.label, p.firstLoggedStep, p.steps.map((s) => s.logged)])).toEqual(plain.map((p) => [p.stealth, p.label, p.firstLoggedStep, p.steps.map((s) => s.logged)]));
      for (const [i, p] of withAlarms.entries()) {
        const path = patched.attackPaths[i];
        expect(p.firstAlertedStep === null || (p.firstAlertedStep >= 1 && p.firstAlertedStep <= p.steps.length)).toBe(true);
        if (p.firstAlertedBasis === 'alarm' && p.firstAlertedStep !== null) {
          expect(p.steps[p.firstAlertedStep - 1]?.logged).toBe(true);
          expect(decoys.has(path?.nodes[p.firstAlertedStep] ?? '')).toBe(true);
        }
        if (p.firstAlertedStep === null) expect(p.firstAlertedBasis).toBeNull();
      }
      // The listed paths contain no decoy, and no detector is in the houses: without a decoy or a GuardDuty row it is null.
      for (const p of plain) expect(p.firstAlertedStep).toBeNull();
    })();
  });
});
