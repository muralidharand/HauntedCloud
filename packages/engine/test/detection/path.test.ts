import { describe, expect, it } from 'vitest';
import { pathDetection, type AttackPath, type EdgeDetection } from '../../src/index';

const NODES = ['internet', 'a', 'b', 'c'];
const mkPath = (kinds: Array<{ kind: string; kinds?: string[] }>): AttackPath =>
  ({
    id: 'P1',
    nodes: NODES.slice(0, kinds.length + 1),
    steps: kinds.map((k, i) => ({
      from: NODES[i],
      to: NODES[i + 1],
      kind: k.kind,
      edges: (k.kinds ?? [k.kind]).map((kind) => ({ kind, logged: null })),
    })),
  }) as unknown as AttackPath;
const det = (from: string, kind: string, to: string, logged: boolean | null, extra: Partial<EdgeDetection> = {}): EdgeDetection => ({
  key: `${from}|${kind}|${to}`,
  logged,
  sources: logged === true ? ['cloudtrail-data'] : [],
  alerts: [],
  reason: logged === true ? 'covered' : logged === false ? 'no-source' : 'unknown-config',
  ...extra,
});

describe('pathDetection', () => {
  it('all steps false: stealth 1, silent end to end', () => {
    const [p] = pathDetection([mkPath([{ kind: 'network' }, { kind: 'read' }])], [det('internet', 'network', 'a', false), det('a', 'read', 'b', false)]);
    expect(p).toMatchObject({ stealth: 1, silentSteps: 2, loggedSteps: 0, unknownSteps: 0, label: 'silent end to end' });
  });
  it('a null step and no true step: visibility unknown; unknown steps are never silent', () => {
    const [p] = pathDetection([mkPath([{ kind: 'network' }, { kind: 'runs-as' }, { kind: 'read' }])], [det('internet', 'network', 'a', false), det('a', 'runs-as', 'b', null), det('b', 'read', 'c', false)]);
    expect(p).toMatchObject({ silentSteps: 2, unknownSteps: 1, loggedSteps: 0, label: 'visibility unknown' });
    expect(p!.stealth).toBeCloseTo(2 / 3);
  });
  it('a true step with other steps: partly visible, even with silent and unknown steps', () => {
    const [p] = pathDetection([mkPath([{ kind: 'network' }, { kind: 'runs-as' }, { kind: 'read' }])], [det('internet', 'network', 'a', false), det('a', 'runs-as', 'b', null), det('b', 'read', 'c', true)]);
    expect(p).toMatchObject({ loggedSteps: 1, label: 'partly visible', firstLoggedStep: 3 });
  });
  it('all steps true: stealth 0, no label', () => {
    const [p] = pathDetection([mkPath([{ kind: 'read' }])], [det('internet', 'read', 'a', true)]);
    expect(p).toMatchObject({ stealth: 0, loggedSteps: 1, label: null, firstLoggedStep: 1 });
  });
  it('a collapsed step takes the least-logged value of its edges, the deciding reason and the union of alerts', () => {
    const path = mkPath([{ kind: 'read', kinds: ['read', 'write'] }]);
    const edges = [
      det('internet', 'read', 'a', true, { alerts: ['X'] }),
      det('internet', 'write', 'a', false, { alerts: ['A', 'X'] }),
    ];
    const [p] = pathDetection([path], edges);
    expect(p!.steps[0]).toMatchObject({ logged: false, reason: 'no-source', alerts: ['A', 'X'], sources: ['cloudtrail-data'], kind: 'read' });
    expect(p!.silentSteps).toBe(1);
  });
  it('firstLoggedStep is null without a recorded step and 1-based otherwise', () => {
    const none = pathDetection([mkPath([{ kind: 'network' }, { kind: 'read' }])], [det('internet', 'network', 'a', false), det('a', 'read', 'b', null)]);
    expect(none[0]!.firstLoggedStep).toBeNull();
    const second = pathDetection([mkPath([{ kind: 'network' }, { kind: 'read' }])], [det('internet', 'network', 'a', null), det('a', 'read', 'b', true)]);
    expect(second[0]!.firstLoggedStep).toBe(2);
  });
  it('alerts never change stealth, firstLoggedStep or the label', () => {
    const plain = pathDetection([mkPath([{ kind: 'read' }])], [det('internet', 'read', 'a', false)]);
    const alerted = pathDetection([mkPath([{ kind: 'read' }])], [det('internet', 'read', 'a', false, { alerts: ['Z'] })]);
    // Only the alert metrics differ (a GuardDuty row makes the step a may-alert; first-alerted.test.ts covers them).
    expect({ ...alerted[0], steps: undefined, firstAlertedStep: undefined, firstAlertedBasis: undefined }).toEqual({
      ...plain[0],
      steps: undefined,
      firstAlertedStep: undefined,
      firstAlertedBasis: undefined,
    });
    expect(plain[0]).toMatchObject({ firstAlertedStep: null, firstAlertedBasis: null });
    expect(alerted[0]).toMatchObject({ firstAlertedStep: 1, firstAlertedBasis: 'may-alert' });
  });
});
