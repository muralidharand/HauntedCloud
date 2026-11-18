import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mappingRowFor } from '../../src/detection/mappings';
import { scan, stepLogged, type AnalyzedScanResult, type NormalizedResource } from '../../src/index';
import { logging } from '../detection/plan-helpers';
import { arbDetectionCase, arbLoggingResource, arbShuffled, arbTrail } from './detection-generators';

/**
 * Properties 17 to 20 and 22 of .kiro/steering/detection-coverage.md (21 is in visibility.properties.test.ts),
 * plus the plan-level rules of the `false` versus `null` definition. At least 100 runs each; a failing run
 * prints its seed (fast-check), and FC_SEED reruns it.
 */
const seed = process.env['FC_SEED'] === undefined ? undefined : Number(process.env['FC_SEED']);
const run = { numRuns: 150, ...(seed === undefined ? {} : { seed }) };

const loggedOf = (r: AnalyzedScanResult): Map<string, boolean | null> => new Map(r.detection.edges.map((e) => [e.key, e.logged]));
const resetLogged = <T>(value: T): T => JSON.parse(JSON.stringify(value).replace(/"logged":(true|false)/g, '"logged":null')) as T;
const scanOf = (resources: NormalizedResource[], detection = true): AnalyzedScanResult => scan({ resources, options: { kPathsPerJewel: 5, detection } });

describe('property 17: adding a logging resource never lowers a logged step (detection-coverage.md)', () => {
  it('a trail, flow log, detector or Bedrock logging never turns a true edge into false or null; a detector never changes logged', () => {
    fc.assert(
      fc.property(arbDetectionCase, ({ base, logs, extra }) => {
        const before = loggedOf(scanOf([...base, ...logs]));
        const after = loggedOf(scanOf([...base, ...logs, extra]));
        for (const [key, value] of before) if (value === true) expect(after.get(key), `${key} must stay true`).toBe(true);
        if (extra.detection?.logging?.kind === 'guardduty' || extra.detection?.logging?.kind === 'bedrock-invocation') {
          expect([...after]).toEqual([...before]);
        }
      }),
      run,
    );
  });
});

describe('property 18: the detection analysis changes only the logged fields', () => {
  it('graph, attack paths, choke points and fix set equal those of a scan without detection, except logged', () => {
    fc.assert(
      fc.property(arbDetectionCase, ({ base, logs }) => {
        const resources = [...base, ...logs];
        const on = scanOf(resources);
        const off = scanOf(resources, false);
        expect(resetLogged(on.graph)).toEqual(off.graph);
        expect(resetLogged(on.attackPaths)).toEqual(off.attackPaths);
        expect(resetLogged(on.entryPoints)).toEqual(off.entryPoints);
        expect(on.crownJewels).toEqual(off.crownJewels);
        expect(on.chokePoints).toEqual(off.chokePoints);
        expect(on.minimalFixSet).toEqual(off.minimalFixSet);
        expect(on.meta).toEqual(off.meta);
        for (const e of on.graph.edges) expect(['boolean', 'object']).toContain(typeof e.logged);
      }),
      run,
    );
  });
});

describe('property 19: detection is deterministic', () => {
  it('a shuffled resource list (nested selector lists shuffled too) gives a deep-equal result', () => {
    fc.assert(
      fc.property(
        arbDetectionCase.chain(({ base, logs }) => arbShuffled([...base, ...logs]).map((shuffled) => ({ original: [...base, ...logs], shuffled }))),
        ({ original, shuffled }) => {
          expect(scanOf(shuffled)).toEqual(scanOf(original));
          expect(scanOf(original)).toEqual(scanOf(original));
        },
      ),
      run,
    );
  });
});

describe('property 20: stealth, labels and firstLoggedStep', () => {
  it('stealth is in [0, 1], the labels follow the step values, and firstLoggedStep is the first true step', () => {
    fc.assert(
      fc.property(arbDetectionCase, ({ base, logs }) => {
        const r = scanOf([...base, ...logs]);
        expect(r.detection.paths).toHaveLength(r.attackPaths.length);
        r.detection.paths.forEach((p, i) => {
          const path = r.attackPaths[i]!;
          const values = path.steps.map((s) => s.logged);
          expect(p.steps.map((s) => s.logged)).toEqual(values);
          expect(p.stealth).toBeGreaterThanOrEqual(0);
          expect(p.stealth).toBeLessThanOrEqual(1);
          expect(p.stealth).toBeCloseTo(values.filter((v) => v === false).length / values.length, 10);
          expect(p.silentSteps + p.loggedSteps + p.unknownSteps).toBe(values.length);
          if (values.every((v) => v === false)) {
            expect(p.stealth).toBe(1);
            expect(p.label).toBe('silent end to end');
          } else {
            expect(p.label).not.toBe('silent end to end');
          }
          if (values.includes(true)) {
            expect(p.label === 'silent end to end' || p.label === 'visibility unknown').toBe(false);
            expect(p.firstLoggedStep).toBe(values.indexOf(true) + 1);
          } else {
            expect(p.firstLoggedStep).toBeNull();
          }
          if (values.includes(true) && !values.every((v) => v === true)) expect(p.label).toBe('partly visible');
          if (!values.includes(true) && values.includes(null) && !values.every((v) => v === false)) expect(p.label).toBe('visibility unknown');
          if (p.firstLoggedStep !== null) expect(p.firstLoggedStep).toBeLessThanOrEqual(values.length);
        });
      }),
      run,
    );
  });
});

describe('property 22: a step takes the least-logged value of its edges', () => {
  const arbValues = fc.array(fc.constantFrom<boolean | null>(true, false, null), { minLength: 1, maxLength: 6 });
  it('false if any is false, else null if any is null, else true, whatever the order', () => {
    fc.assert(
      fc.property(arbValues, fc.nat(), (values, rotate) => {
        const expected = values.includes(false) ? false : values.includes(null) ? null : true;
        const edges = values.map((logged) => ({ logged }));
        expect(stepLogged(edges)).toBe(expected);
        const k = rotate % values.length;
        expect(stepLogged([...edges.slice(k), ...edges.slice(0, k)])).toBe(expected);
        expect(stepLogged([...edges].reverse())).toBe(expected);
      }),
      run,
    );
  });
  it('a scanned path step equals stepLogged of its edges', () => {
    fc.assert(
      fc.property(arbDetectionCase, ({ base, logs }) => {
        for (const p of scanOf([...base, ...logs]).attackPaths) for (const s of p.steps) expect(s.logged).toBe(stepLogged(s.edges));
      }),
      run,
    );
  });
});

describe('plan-level rules of false versus null', () => {
  it('a plan with no logging resource has no true edge', () => {
    fc.assert(
      fc.property(arbDetectionCase, ({ base }) => {
        expect([...loggedOf(scanOf(base)).values()]).not.toContain(true);
      }),
      run,
    );
  });

  it('a disabled trail equals no trail', () => {
    fc.assert(
      fc.property(arbDetectionCase, arbTrail, ({ base }, trail) => {
        const disabled = logging('aws_cloudtrail.off', 'cloudtrail', { logging: { ...trail, enabled: false } });
        expect(loggedOf(scanOf([...base, disabled]))).toEqual(loggedOf(scanOf(base)));
      }),
      run,
    );
  });

  it('an Unknown trail attribute never gives false for the edges it might cover', () => {
    fc.assert(
      fc.property(arbDetectionCase, arbTrail, ({ base }, trail) => {
        const unknownTrail = logging('aws_cloudtrail.u', 'cloudtrail', { logging: { ...trail, enabled: 'unknown' } });
        const r = scanOf([...base, unknownTrail]);
        const nodes = new Map(r.graph.nodes.map((n) => [n.id, n]));
        for (const e of r.graph.edges) {
          const row = mappingRowFor(e, nodes.get(e.from)!, nodes.get(e.to)!);
          if (row?.source === 'cloudtrail-data' || row?.source === 'cloudtrail-mgmt') {
            expect(e.logged, `${e.from} ${e.kind} ${e.to}`).not.toBe(false);
          }
        }
      }),
      run,
    );
  });

  it('every logging resource of every kind is accepted by scan() (generators stay valid)', () => {
    fc.assert(
      fc.property(arbDetectionCase, ({ base, extra }) => {
        expect(() => scanOf([...base, extra])).not.toThrow();
      }),
      run,
    );
    fc.assert(
      fc.property(arbLoggingResource(0), (r) => {
        expect(r.type).toBe('logging');
      }),
      run,
    );
  });
});
