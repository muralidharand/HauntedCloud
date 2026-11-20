import { describe, expect, it } from 'vitest';
import { pathDetection, type AttackPath, type DecoyAlarmMap, type EdgeDetection } from '../../src/index';

const NODES = ['internet', 'a', 'b', 'decoy'];
const mkPath = (kinds: string[]): AttackPath =>
  ({
    id: 'P1',
    nodes: NODES.slice(0, kinds.length + 1),
    steps: kinds.map((kind, i) => ({ from: NODES[i], to: NODES[i + 1], kind, edges: [{ kind, logged: null }] })),
  }) as unknown as AttackPath;
const det = (from: string, kind: string, to: string, logged: boolean | null, alerts: string[] = []): EdgeDetection => ({
  key: `${from}|${kind}|${to}`,
  logged,
  sources: logged === true ? ['cloudtrail-mgmt'] : [],
  alerts,
  reason: logged === true ? 'covered' : logged === false ? 'no-source' : 'unknown-config',
});
const wired = (value: boolean | null): DecoyAlarmMap => new Map([['decoy', { alertWired: value }]]);
const kinds = ['network', 'runs-as', 'read'];
const edges = (touch: boolean | null, guard: string[] = []): EdgeDetection[] => [
  det('internet', 'network', 'a', false),
  det('a', 'runs-as', 'b', null, guard),
  det('b', 'read', 'decoy', touch),
];
const first = (touch: boolean | null, decoys: DecoyAlarmMap, guard: string[] = []) => pathDetection([mkPath(kinds)], edges(touch, guard), decoys)[0]!;

describe('firstAlertedStep', () => {
  it('is null without a decoy and without a detector, and every step alert is null', () => {
    const [p] = pathDetection([mkPath(kinds)], edges(true));
    expect(p).toMatchObject({ firstAlertedStep: null, firstAlertedBasis: null });
    expect(p!.steps.map((s) => s.alert)).toEqual([null, null, null]);
  });

  it('is a may-alert at the step with a GuardDuty row, listing its families', () => {
    const p = first(true, new Map(), ['PrivilegeEscalation:IAMUser/AnomalousBehavior']);
    expect(p).toMatchObject({ firstAlertedStep: 2, firstAlertedBasis: 'may-alert' });
    expect(p.steps[1]!.alert).toEqual({ basis: 'may-alert', families: ['PrivilegeEscalation:IAMUser/AnomalousBehavior'] });
  });

  it('is an alarm at the decoy step when it is wired and the step is logged', () => {
    const p = first(true, wired(true));
    expect(p).toMatchObject({ firstAlertedStep: 3, firstAlertedBasis: 'alarm', firstLoggedStep: 3 });
    expect(p.steps[2]!.alert).toEqual({ basis: 'alarm' });
  });

  it('needs the touch step to be logged: false and null give no alarm', () => {
    for (const touch of [false, null]) expect(first(touch, wired(true))).toMatchObject({ firstAlertedStep: null, firstAlertedBasis: null });
  });

  it('needs the alarm to be wired: false and null (unknown) give no alarm', () => {
    for (const value of [false, null]) expect(first(true, wired(value))).toMatchObject({ firstAlertedStep: null });
  });

  it('lets the alarm win over a may-alert at the same step, and the earlier step win otherwise', () => {
    const samePath = { ...mkPath(['read']), nodes: ['internet', 'decoy'], steps: [{ from: 'internet', to: 'decoy', kind: 'read', edges: [{ kind: 'read', logged: null }] }] } as unknown as AttackPath;
    const [alarm] = pathDetection([samePath], [det('internet', 'read', 'decoy', true, ['X'])], wired(true));
    expect(alarm).toMatchObject({ firstAlertedStep: 1, firstAlertedBasis: 'alarm' });
    const earlier = first(true, wired(true), ['Y']);
    expect(earlier).toMatchObject({ firstAlertedStep: 2, firstAlertedBasis: 'may-alert' });
  });

  it('is null or within [1, steps], and its basis alarm implies a logged decoy step', () => {
    for (const touch of [true, false, null]) {
      for (const wire of [true, false, null]) {
        for (const guard of [[], ['Z']]) {
          const p = first(touch, wired(wire), guard);
          if (p.firstAlertedStep !== null) {
            expect(p.firstAlertedStep).toBeGreaterThanOrEqual(1);
            expect(p.firstAlertedStep).toBeLessThanOrEqual(p.steps.length);
          }
          if (p.firstAlertedBasis === 'alarm') {
            const step = p.steps[p.firstAlertedStep! - 1]!;
            expect(step.logged).toBe(true);
            expect(step.to).toBe('decoy');
          }
        }
      }
    }
  });

  it('never changes stealth, label, counts, firstLoggedStep or any other old field', () => {
    for (const touch of [true, false, null]) {
      const plain = pathDetection([mkPath(kinds)], edges(touch));
      const decorated = pathDetection([mkPath(kinds)], edges(touch, ['Z']), wired(true));
      const oldFields = (p: (typeof plain)[number]) => {
        const { stealth, loggedSteps, silentSteps, unknownSteps, label, firstLoggedStep } = p;
        return { stealth, loggedSteps, silentSteps, unknownSteps, label, firstLoggedStep };
      };
      expect(oldFields(decorated[0]!)).toEqual(oldFields(plain[0]!));
      // The per-step logged values, sources and alerts are equal too.
      expect(decorated[0]!.steps.map((s) => [s.logged, s.sources, s.reason])).toEqual(plain[0]!.steps.map((s) => [s.logged, s.sources, s.reason]));
    }
  });
});
