import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FIX_RULES, GRAPH_VERSION, estimateFixCost, makeFixCostContext, stepFixCost, type Edge, type EdgeKind, type Node, type NodeType, type SecurityGraph } from '../../src/index';
import { collapseEdges } from '../../src/analysis/collapse';
import { HOUSES_DIR, listHouses, readKeyText, scanHouse } from '../../scripts/house-answers';

const node = (id: string, type: NodeType, findings: string[] = []): Node => ({
  id,
  type,
  subtype: 'test',
  name: id,
  source: { file: 'test.tf', line: 1 },
  tags: {},
  exposure: 0,
  sensitivity: 0,
  findings,
});
const edge = (from: string, to: string, kind: EdgeKind): Edge => ({
  from,
  to,
  kind,
  technique: '',
  weight: 1,
  confidence: 'certain',
  evidence: { file: 'test.tf', line: 1, statement: 's' },
  logged: null,
});

const ADMIN = 'iam:admin-equivalent';
const SERVICE = 'net:service-port-open';

/** A graph with every node a case needs; the edge under test is built per case. */
const graphOf = (nodes: Node[]): SecurityGraph => ({ version: GRAPH_VERSION, nodes: [node('internet', 'internet'), ...nodes], edges: [] });
const rule = (e: Edge, nodes: Node[]) => estimateFixCost(e, graphOf(nodes));

describe('estimateFixCost: one case per rule, plus a near miss', () => {
  it('FC-1 runs-as = 4 (replace the attached role)', () => {
    const nodes = [node('compute:c', 'compute'), node('identity:r', 'identity')];
    expect(rule(edge('compute:c', 'identity:r', 'runs-as'), nodes)).toMatchObject({ rule: 'FC-1', cost: 4 });
  });

  it('FC-2 credential = 4', () => {
    const nodes = [node('secret:s', 'secret'), node('data:d', 'data')];
    expect(rule(edge('secret:s', 'data:d', 'credential'), nodes)).toMatchObject({ rule: 'FC-2', cost: 4 });
  });

  it('FC-3 assume from the internet = 1, FC-4 assume between roles = 3', () => {
    const nodes = [node('identity:a', 'identity'), node('identity:b', 'identity')];
    expect(rule(edge('internet', 'identity:a', 'assume'), nodes)).toMatchObject({ rule: 'FC-3', cost: 1 });
    expect(rule(edge('identity:a', 'identity:b', 'assume'), nodes)).toMatchObject({ rule: 'FC-4', cost: 3 });
  });

  it('FC-5 read, write, escalate and invoke from an admin-equivalent identity = 3; the same edges from another identity do not match it', () => {
    const admin = node('identity:admin', 'identity', [ADMIN]);
    const plain = node('identity:plain', 'identity');
    const target = node('data:d', 'data');
    const fn = node('compute:f', 'compute');
    for (const kind of ['read', 'write', 'escalate'] as const) {
      expect(rule(edge('identity:admin', 'data:d', kind), [admin, target])).toMatchObject({ rule: 'FC-5', cost: 3 });
      expect(rule(edge('identity:plain', 'data:d', kind), [plain, target])).toMatchObject({ rule: 'FC-7', cost: 1 });
    }
    expect(rule(edge('identity:admin', 'compute:f', 'invoke'), [admin, fn])).toMatchObject({ rule: 'FC-5', cost: 3 });
    expect(rule(edge('identity:plain', 'compute:f', 'invoke'), [plain, fn])).toMatchObject({ rule: 'FC-8', cost: 1 });
  });

  it('the admin finding only counts on an identity node', () => {
    const notIdentity = node('compute:c', 'compute', [ADMIN]);
    const target = node('data:d', 'data');
    expect(rule(edge('compute:c', 'data:d', 'read'), [notIdentity, target]).rule).toBe('FC-15');
  });

  it('FC-6 pass-role = 1, even from an admin-equivalent identity', () => {
    const admin = node('identity:admin', 'identity', [ADMIN]);
    const other = node('identity:o', 'identity');
    expect(rule(edge('identity:admin', 'identity:o', 'pass-role'), [admin, other])).toMatchObject({ rule: 'FC-6', cost: 1 });
  });

  it('FC-8 invoke from an ai node = 1', () => {
    const ai = node('ai:a', 'ai');
    const fn = node('compute:f', 'compute');
    expect(rule(edge('ai:a', 'compute:f', 'invoke'), [ai, fn])).toMatchObject({ rule: 'FC-8', cost: 1 });
  });

  it('FC-9 any kind from an entry node to compute or ai = 3', () => {
    const entry = node('entry:e', 'entry');
    expect(rule(edge('entry:e', 'compute:c', 'invoke'), [entry, node('compute:c', 'compute')])).toMatchObject({ rule: 'FC-9', cost: 3 });
    expect(rule(edge('entry:e', 'compute:c', 'network'), [entry, node('compute:c', 'compute')])).toMatchObject({ rule: 'FC-9', cost: 3 });
    expect(rule(edge('entry:e', 'ai:a', 'prompt'), [entry, node('ai:a', 'ai')])).toMatchObject({ rule: 'FC-9', cost: 3 });
    // near miss: entry to a data node is not a backend
    expect(rule(edge('entry:e', 'data:d', 'read'), [entry, node('data:d', 'data')]).rule).toBe('FC-15');
  });

  it('FC-10 internet network edge with only admin or all-ports findings = 1', () => {
    for (const finding of ['net:admin-port-open:22', 'net:all-ports-open']) {
      const target = node('compute:c', 'compute', [finding]);
      expect(rule(edge('internet', 'compute:c', 'network'), [target])).toMatchObject({ rule: 'FC-10', cost: 1 });
    }
  });

  it('FC-11 internet network edge with a service port = 3, even when admin ports are open too', () => {
    const target = node('compute:c', 'compute', ['net:admin-port-open:22', SERVICE]);
    expect(rule(edge('internet', 'compute:c', 'network'), [target])).toMatchObject({ rule: 'FC-11', cost: 3 });
  });

  it('an internet network edge with no port finding (for example a public RDS) falls to FC-15', () => {
    const target = node('data:db', 'data', ['rds:publicly-accessible']);
    expect(rule(edge('internet', 'data:db', 'network'), [target])).toMatchObject({ rule: 'FC-15', cost: 3 });
  });

  it('FC-12 public read from the internet = 2', () => {
    const bucket = node('data:b', 'data');
    expect(rule(edge('internet', 'data:b', 'read'), [bucket])).toMatchObject({ rule: 'FC-12', cost: 2 });
  });

  it('FC-13 invoke or prompt from the internet = 3', () => {
    expect(rule(edge('internet', 'entry:e', 'invoke'), [node('entry:e', 'entry')])).toMatchObject({ rule: 'FC-13', cost: 3 });
    expect(rule(edge('internet', 'ai:a', 'prompt'), [node('ai:a', 'ai')])).toMatchObject({ rule: 'FC-13', cost: 3 });
  });

  it('FC-14 a network edge that is not from the internet = 1', () => {
    expect(rule(edge('compute:a', 'data:d', 'network'), [node('compute:a', 'compute'), node('data:d', 'data')])).toMatchObject({ rule: 'FC-14', cost: 1 });
  });

  it('FC-15 default = 3 for a shape no rule describes', () => {
    expect(rule(edge('data:d', 'compute:c', 'write'), [node('data:d', 'data'), node('compute:c', 'compute')])).toMatchObject({ rule: 'FC-15', cost: 3 });
  });

  it('returns the fix text and the reason of the rule', () => {
    const estimate = rule(edge('internet', 'identity:a', 'assume'), [node('identity:a', 'identity')]);
    expect(estimate.fix).toContain('Pin the trust policy');
    expect(estimate.reason).toContain('Narrows who may assume');
  });

  it('accepts a prebuilt context as well as a graph', () => {
    const nodes = [node('identity:a', 'identity')];
    const e = edge('internet', 'identity:a', 'assume');
    expect(estimateFixCost(e, makeFixCostContext(graphOf(nodes)))).toEqual(estimateFixCost(e, graphOf(nodes)));
  });
});

describe('stepFixCost', () => {
  const ctx = makeFixCostContext(graphOf([node('identity:r', 'identity'), node('data:d', 'data'), node('identity:admin', 'identity', [ADMIN])]));

  it('costs a step at the max of its edges', () => {
    // read (FC-7 = 1) and credential (FC-2 = 4) between the same pair: the step costs 4
    const step = stepFixCost([edge('identity:r', 'data:d', 'read'), edge('identity:r', 'data:d', 'credential')], ctx);
    expect(step).toMatchObject({ cost: 4, rule: 'FC-2' });
  });

  it('breaks a tie on cost by the lowest rule id in code-unit order', () => {
    // pass-role (FC-6) and write from a plain identity (FC-7) both cost 1
    const step = stepFixCost([edge('identity:r', 'data:d', 'write'), edge('identity:r', 'data:d', 'pass-role')], ctx);
    expect(step).toMatchObject({ cost: 1, rule: 'FC-6' });
  });

  it('needs at least one edge', () => {
    expect(() => stepFixCost([], ctx)).toThrow();
  });
});

describe('the rule list and the rubric in security-rules.md', () => {
  const doc = readFileSync(fileURLToPath(new URL('../../../../.kiro/steering/security-rules.md', import.meta.url)), 'utf8');
  const rows = [...doc.matchAll(/^\|\s*(FC-\d+)(?:\s*\(default\))?\s*\|(.*)\|\s*$/gm)].map((m) => {
    const cells = (m[2] as string).split('|').map((c) => c.trim());
    return { id: m[1] as string, cost: Number(cells[cells.length - 2]) };
  });

  it('lists the same rule ids, in the same order, with the same costs', () => {
    expect(rows.length).toBeGreaterThan(0);
    expect(FIX_RULES.map((r) => ({ id: r.id, cost: r.cost }))).toEqual(rows);
  });

  it('keeps FC-15 as the last, catch-all rule and every rule has a fix and a reason', () => {
    expect(FIX_RULES[FIX_RULES.length - 1]?.id).toBe('FC-15');
    for (const r of FIX_RULES) {
      expect(r.fix.length).toBeGreaterThan(0);
      expect(r.reason.length).toBeGreaterThan(0);
      expect(r.cost).toBeGreaterThanOrEqual(1);
      expect(r.cost).toBeLessThanOrEqual(5);
    }
  });
});

describe('the recorded answer key costs', () => {
  interface Recorded {
    from: string;
    to: string;
    kind: string;
    fixCost: number;
  }
  it('discovers the three houses', () => {
    expect(listHouses().length).toBeGreaterThanOrEqual(3);
    expect(HOUSES_DIR.length).toBeGreaterThan(0);
  });

  for (const house of listHouses()) {
    it(`${house}: the estimate equals the recorded fixCost of every choke point and fix set edge`, () => {
      const result = scanHouse(house);
      const collapsed = collapseEdges(result.graph);
      const ctx = makeFixCostContext(result.graph);
      const key = JSON.parse(readKeyText(house)) as { chokePoints: Recorded[]; minimalFixSet: Recorded[] };
      const mismatches: string[] = [];
      for (const recorded of [...key.chokePoints, ...key.minimalFixSet]) {
        const step = collapsed.step(recorded.from, recorded.to);
        if (step === undefined) {
          mismatches.push(`${recorded.from}>${recorded.to}>${recorded.kind}: no such step in the scanned graph`);
          continue;
        }
        const estimate = stepFixCost(step.edges, ctx);
        if (estimate.cost !== recorded.fixCost) {
          mismatches.push(`${recorded.from}>${recorded.to}>${recorded.kind}: recorded ${recorded.fixCost}, estimated ${estimate.cost} (${estimate.rule}: ${estimate.fix})`);
        }
      }
      expect(mismatches).toEqual([]);
    });
  }
});
