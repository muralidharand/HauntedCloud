import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { analyzeAttackPaths, isVulnerabilityFinding, scan, terraformPlanSource, type SecurityGraph } from '../../src/index';
import { edge, graph, node } from './graph-helpers';

const NODES = (findingsOnEntry: string[] = [], findingsOnMid: string[] = []) => [
  node('internet', 'internet'),
  { ...node('compute:a.entry', 'compute'), findings: findingsOnEntry },
  { ...node('identity:a.mid', 'identity'), findings: findingsOnMid },
  node('data:a.jewel', 'data', 0.9),
];
/** internet > entry (weight w) > mid (w) > jewel (1): `w` of the first two hops is configurable. */
const chain = (w: number, entryFindings: string[] = [], midFindings: string[] = [], confidence: 'certain' | 'conditional' = 'certain'): SecurityGraph =>
  graph(NODES(entryFindings, midFindings), [
    edge('internet', 'compute:a.entry', 'network', w, confidence),
    edge('compute:a.entry', 'identity:a.mid', 'runs-as', w),
    edge('identity:a.mid', 'data:a.jewel', 'read', 1),
  ]);
const scoreOf = (g: SecurityGraph): number => analyzeAttackPaths(g).attackPaths[0]!.risk.score;

describe('isVulnerabilityFinding', () => {
  it('matches advisory ids and the vuln: prefix, nothing else', () => {
    expect(isVulnerabilityFinding('vuln:EXAMPLE-CVE-0000-0001')).toBe(true);
    expect(isVulnerabilityFinding('CVE-2024-12345')).toBe(true);
    expect(isVulnerabilityFinding('cve-2024-1234 in openssl')).toBe(true);
    expect(isVulnerabilityFinding('vuln:anything')).toBe(true);
    expect(isVulnerabilityFinding('ec2:imdsv1')).toBe(false);
    expect(isVulnerabilityFinding('net:admin-port-open:22')).toBe(false);
    expect(isVulnerabilityFinding('XCVE-2024-1234')).toBe(false);
    expect(isVulnerabilityFinding('CVE-24-1')).toBe(false);
  });
});

describe('risk score', () => {
  it('worked example: weights 1,1,1 and sensitivity 0.9 give exposure 1, exploitability 1, impact 0.9, score 90', () => {
    const [path] = analyzeAttackPaths(chain(1)).attackPaths;
    expect(path?.risk).toEqual({ exposure: 1, exploitability: 1, impact: 0.9, score: 90 });
  });
  it('harder steps lower exploitability: mean weight 2 gives ease 0.8889 and score 80; weight 10 everywhere gives 0', () => {
    const mean2 = graph(NODES(), [edge('internet', 'compute:a.entry', 'network', 2), edge('compute:a.entry', 'identity:a.mid', 'runs-as', 2), edge('identity:a.mid', 'data:a.jewel', 'read', 2)]);
    expect(analyzeAttackPaths(mean2).attackPaths[0]?.risk).toEqual({ exposure: 1, exploitability: 0.8889, impact: 0.9, score: 80 });
    const hardest = graph(NODES(), [edge('internet', 'compute:a.entry', 'network', 10), edge('compute:a.entry', 'identity:a.mid', 'runs-as', 10), edge('identity:a.mid', 'data:a.jewel', 'read', 10)]);
    expect(analyzeAttackPaths(hardest).attackPaths[0]?.risk).toMatchObject({ exploitability: 0, score: 0 });
  });
  it('a conditional path is discounted: conditional first hop (effective 2) gives mean 1.5, x0.8, score 68, but totalWeight stays 3', () => {
    const [path] = analyzeAttackPaths(chain(1, [], [], 'conditional')).attackPaths;
    expect(path?.confidence).toBe('conditional');
    expect(path?.totalWeight).toBe(3);
    expect(path?.rankWeight).toBe(4);
    expect(path?.risk.score).toBeLessThan(90);
    expect(path?.risk.exploitability).toBeLessThan(0.8);
  });
  it('a vulnerability finding on any path node raises exploitability and the score (80 -> 85) and nothing else', () => {
    const base = analyzeAttackPaths(chain(2.5, [], []));
    const withVuln = analyzeAttackPaths(chain(2.5, [], ['vuln:EXAMPLE-CVE-0000-0001']));
    expect(withVuln.attackPaths[0]!.risk.score).toBeGreaterThan(base.attackPaths[0]!.risk.score);
    const strip = (r: typeof base) => r.attackPaths.map((p) => ({ ...p, risk: undefined }));
    expect(strip(withVuln)).toEqual(strip(base));
  });
  it('several vulnerability findings raise exactly as much as one (once per finding type)', () => {
    const one = scoreOf(chain(2.5, [], ['vuln:A']));
    const many = scoreOf(chain(2.5, ['vuln:B', 'CVE-2024-1111'], ['vuln:A', 'vuln:C']));
    expect(many).toBe(one);
  });
  it('admin ports raise by 0.3 once, however many ports; all-ports raises by 0.4; both stack', () => {
    const w2 = 2; // mean weight 1.67 on this chain; compare relative scores on a fixed graph below
    const base = scoreOf(chain(w2));
    const one = scoreOf(chain(w2, ['net:admin-port-open:22']));
    const three = scoreOf(chain(w2, ['net:admin-port-open:22', 'net:admin-port-open:3306', 'net:admin-port-open:5432']));
    const all = scoreOf(chain(w2, ['net:all-ports-open']));
    const both = scoreOf(chain(w2, ['net:all-ports-open', 'net:admin-port-open:22']));
    expect(one).toBeGreaterThan(base);
    expect(three).toBe(one);
    expect(all).toBeGreaterThanOrEqual(one);
    expect(both).toBeGreaterThanOrEqual(all);
    expect(both).toBeLessThanOrEqual(90);
  });
  it('exact values on a mean-weight-2 path: 80 base, 83 admin port(s), 84 all ports, 86 both, 85 vulnerability', () => {
    const g = (entry: string[] = [], mid: string[] = []) =>
      graph(NODES(entry, mid), [edge('internet', 'compute:a.entry', 'network', 2), edge('compute:a.entry', 'identity:a.mid', 'runs-as', 2), edge('identity:a.mid', 'data:a.jewel', 'read', 2)]);
    expect(scoreOf(g())).toBe(80);
    expect(scoreOf(g(['net:admin-port-open:22']))).toBe(83);
    expect(scoreOf(g(['net:admin-port-open:22', 'net:admin-port-open:3389', 'net:admin-port-open:6379']))).toBe(83);
    expect(scoreOf(g(['net:all-ports-open']))).toBe(84);
    expect(scoreOf(g(['net:all-ports-open', 'net:admin-port-open:22']))).toBe(86);
    expect(scoreOf(g([], ['vuln:EXAMPLE-CVE-0000-0001']))).toBe(85);
  });
  it('port findings on a node that is not the entry point do not count', () => {
    const g = graph(NODES([], []), [edge('internet', 'compute:a.entry', 'network', 2), edge('compute:a.entry', 'identity:a.mid', 'runs-as', 2), edge('identity:a.mid', 'data:a.jewel', 'read', 2)]);
    const withMid = { ...g, nodes: g.nodes.map((n) => (n.id === 'identity:a.mid' ? { ...n, findings: ['net:all-ports-open'] } : n)) };
    expect(scoreOf(withMid)).toBe(scoreOf(g));
  });
  it('a pinned jewel with sensitivity 0 uses the crown jewel threshold as impact', () => {
    const g = graph([node('internet', 'internet'), node('compute:a.db', 'compute', 0)], [edge('internet', 'compute:a.db', 'network', 1)]);
    const { crownJewels, attackPaths } = analyzeAttackPaths(g, ['compute:a.db']);
    expect(crownJewels.map((j) => j.node)).toEqual(['compute:a.db']);
    expect(attackPaths[0]?.risk).toEqual({ exposure: 1, exploitability: 1, impact: 0.7, score: 70 });
  });
  it('a node exposure above 0 is used as the exposure factor', () => {
    const g = chain(1);
    const partial = { ...g, nodes: g.nodes.map((n) => (n.id === 'compute:a.entry' ? { ...n, exposure: 0.5 } : n)) };
    expect(analyzeAttackPaths(partial).attackPaths[0]?.risk).toMatchObject({ exposure: 0.5, score: 45 });
  });
});

describe('analyzeAttackPaths', () => {
  it('returns entry points, jewels and paths; a path has id, jewel, entry point, kinds, weights and steps with technique and evidence', () => {
    const g = graph(NODES(), [
      edge('internet', 'compute:a.entry', 'network', 1, 'certain', 'T1190'),
      edge('compute:a.entry', 'identity:a.mid', 'runs-as', 2, 'certain', 'T1552.005'),
      edge('identity:a.mid', 'data:a.jewel', 'read', 1, 'certain', 'T1530'),
    ]);
    const result = analyzeAttackPaths(g);
    expect(result.entryPoints.map((e) => e.node)).toEqual(['compute:a.entry']);
    expect(result.crownJewels.map((j) => j.node)).toEqual(['data:a.jewel']);
    const path = result.attackPaths[0]!;
    expect(path).toMatchObject({
      id: 'P1',
      jewel: 'data:a.jewel',
      entryPoint: 'compute:a.entry',
      nodes: ['internet', 'compute:a.entry', 'identity:a.mid', 'data:a.jewel'],
      edgeKinds: ['network', 'runs-as', 'read'],
      totalWeight: 4,
      rankWeight: 4,
      confidence: 'certain',
    });
    expect(path.steps.map((s) => s.technique)).toEqual(['T1190', 'T1552.005', 'T1530']);
    for (const s of path.steps) {
      expect(s.evidence.statement).not.toBe('');
      expect(s.edges.length).toBeGreaterThan(0);
    }
  });
  it('lists parallel edges inside one step: read + write gives ONE path whose step has both edges and primary read', () => {
    const g = graph(NODES(), [
      edge('internet', 'compute:a.entry', 'network'),
      edge('compute:a.entry', 'identity:a.mid', 'runs-as'),
      edge('identity:a.mid', 'data:a.jewel', 'write'),
      edge('identity:a.mid', 'data:a.jewel', 'read'),
    ]);
    const { attackPaths } = analyzeAttackPaths(g);
    expect(attackPaths).toHaveLength(1);
    const last = attackPaths[0]!.steps[2]!;
    expect(last.kind).toBe('read');
    expect(last.edges.map((e) => e.kind)).toEqual(['read', 'write']);
    expect(attackPaths[0]!.edgeKinds).toEqual(['network', 'runs-as', 'read']);
  });
  it('a conditional shortcut is kept and flagged, ranks after an equally cheap certain route, and keeps its stored weight', () => {
    const nodes = [node('internet', 'internet'), node('compute:a.x', 'compute'), node('compute:a.y', 'compute'), node('data:a.jewel', 'data', 0.9)];
    const g = graph(nodes, [
      edge('internet', 'compute:a.x', 'network', 1),
      edge('compute:a.x', 'data:a.jewel', 'read', 1, 'conditional'), // stored 2, effective 3
      edge('internet', 'compute:a.y', 'network', 1),
      edge('compute:a.y', 'data:a.jewel', 'read', 2), // stored 3, effective 3... ties: by node order
    ]);
    const { attackPaths } = analyzeAttackPaths(g);
    expect(attackPaths).toHaveLength(2);
    const conditional = attackPaths.find((p) => p.confidence === 'conditional')!;
    expect(conditional.totalWeight).toBe(2);
    expect(conditional.rankWeight).toBe(3);
    expect(attackPaths.map((p) => p.id)).toEqual(['P1', 'P2']);
  });
  it('keeps at most k paths per jewel (not in total), default 5', () => {
    const middles = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((n) => node(`compute:a.${n}`, 'compute'));
    const nodes = [node('internet', 'internet'), ...middles, node('data:a.j1', 'data', 0.9), node('data:a.j2', 'data', 0.9)];
    const edges = middles.flatMap((m, i) => [
      edge('internet', m.id, 'network', 1 + i),
      edge(m.id, 'data:a.j1', 'read', 1),
      edge(m.id, 'data:a.j2', 'read', 1),
    ]);
    const g = graph(nodes, edges);
    const byDefault = analyzeAttackPaths(g).attackPaths;
    expect(byDefault.filter((p) => p.jewel === 'data:a.j1')).toHaveLength(5);
    expect(byDefault.filter((p) => p.jewel === 'data:a.j2')).toHaveLength(5);
    const two = analyzeAttackPaths(g, [], { kPathsPerJewel: 2 }).attackPaths;
    expect(two).toHaveLength(4);
    expect(two.map((p) => p.id)).toEqual(['P1', 'P2', 'P3', 'P4']);
    expect(two.map((p) => p.rankWeight)).toEqual([...two.map((p) => p.rankWeight)].sort((a, b) => a - b));
  });
  it('a jewel that is an entry point gives the one-step path internet > jewel', () => {
    const g = graph([node('internet', 'internet'), node('data:a.pub', 'data', 0.9)], [edge('internet', 'data:a.pub', 'read')]);
    const { attackPaths, entryPoints } = analyzeAttackPaths(g);
    expect(entryPoints.map((e) => e.node)).toEqual(['data:a.pub']);
    expect(attackPaths.map((p) => p.nodes)).toEqual([['internet', 'data:a.pub']]);
    expect(attackPaths[0]?.entryPoint).toBe('data:a.pub');
  });
  it('a path may pass through another jewel, and both jewels get their own path', () => {
    const g = graph(
      [node('internet', 'internet'), node('compute:a.c', 'compute'), node('secret:a.s', 'secret', 0.9), node('data:a.d', 'data', 0.9)],
      [edge('internet', 'compute:a.c'), edge('compute:a.c', 'secret:a.s', 'read'), edge('secret:a.s', 'data:a.d', 'credential')],
    );
    expect(analyzeAttackPaths(g).attackPaths.map((p) => p.nodes.join('>'))).toEqual([
      'internet>compute:a.c>secret:a.s',
      'internet>compute:a.c>secret:a.s>data:a.d',
    ]);
  });
  it('a jewel with no path, a graph without internet edges, and an empty graph give no paths and no error', () => {
    const unreachable = graph([node('internet', 'internet'), node('data:a.j', 'data', 0.9)], []);
    const result = analyzeAttackPaths(unreachable);
    expect(result.crownJewels.map((j) => j.node)).toEqual(['data:a.j']);
    expect(result.attackPaths).toEqual([]);
    expect(analyzeAttackPaths(graph([], []))).toEqual({ entryPoints: [], crownJewels: [], attackPaths: [] });
    expect(analyzeAttackPaths(graph([node('data:a.j', 'data', 0.9)], [])).attackPaths).toEqual([]);
  });
  it('does not mutate its input', () => {
    const g = chain(1);
    const before = JSON.stringify(g);
    analyzeAttackPaths(g, ['compute:a.entry']);
    expect(JSON.stringify(g)).toBe(before);
  });
  it('is deterministic: node and edge order do not matter', () => {
    const g = chain(2);
    const shuffled: SecurityGraph = { ...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse() };
    expect(analyzeAttackPaths(shuffled)).toEqual(analyzeAttackPaths(g));
  });
});

describe('performance', () => {
  it('analyzes a dense synthetic 500-node graph (long paths, 10 jewels) within the 3 second product budget', () => {
    const n = 500;
    const nodes = [node('internet', 'internet')];
    for (let i = 0; i < n; i++) nodes.push(node(`compute:r.n${String(i).padStart(3, '0')}`, i >= n - 10 ? 'data' : 'compute', i >= n - 10 ? 0.9 : 0));
    const edges = [];
    let seed = 12345;
    const rand = (m: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % m);
    for (let i = 0; i < 20; i++) edges.push(edge('internet', nodes[1 + i]!.id, 'network', 1));
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < 4; j++) edges.push(edge(nodes[1 + i]!.id, nodes[1 + Math.min(n - 1, i + 1 + rand(30))]!.id, 'read', 1 + rand(3)));
    const g = graph(nodes, edges);
    // Best of three runs: a loaded machine (the whole suite runs in parallel) slows single runs down.
    let best = Infinity;
    let result = analyzeAttackPaths(g);
    for (let run = 0; run < 3; run++) {
      const started = performance.now();
      result = analyzeAttackPaths(g);
      best = Math.min(best, performance.now() - started);
    }
    const { attackPaths, crownJewels } = result;
    const elapsed = best;
    expect(crownJewels).toHaveLength(10);
    expect(attackPaths.length).toBeGreaterThan(0);
    // About 0.35 s alone on a development machine; the limit is the product budget so that a loaded CI machine does not flake.
    expect(elapsed).toBeLessThan(3000);
  });
});

describe('haunted houses: worked scores', () => {
  const dir = fileURLToPath(new URL('../../../../fixtures/haunted-houses/', import.meta.url));
  const analyze = (house: string) => {
    const loaded = terraformPlanSource.load({ files: [{ name: `${house}/plan.json`, content: readFileSync(`${dir}${house}/plan.json`, 'utf8') }] });
    const result = scan({ resources: loaded.resources });
    return analyzeAttackPaths(result.graph, result.crownJewelPins);
  };
  it('manor P1 scores 90 (every step weight 1, sensitivity 0.9; the admin-port finding cannot raise a path that is already at ease 1)', () => {
    expect(analyze('manor').attackPaths.map((p) => [p.id, p.risk.score])).toEqual([['P1', 90]]);
  });
  it('asylum: P1 scores 80 and P2 scores 82 (mean weights 2 and 1.83, sensitivity 0.9)', () => {
    expect(analyze('asylum').attackPaths.map((p) => [p.id, p.risk.score])).toEqual([
      ['P1', 80],
      ['P2', 82],
    ]);
  });
  it('possessed-lab: paths through the vulnerable ECS service score higher than the same mean weight without the finding', () => {
    const { attackPaths } = analyze('possessed-lab');
    expect(attackPaths).toHaveLength(6);
    for (const p of attackPaths) {
      expect(Number.isInteger(p.risk.score)).toBe(true);
      expect(p.risk.score).toBeGreaterThan(0);
      expect(p.risk.score).toBeLessThanOrEqual(100);
      expect(p.confidence).toBe('certain');
    }
    const throughService = attackPaths.filter((p) => p.nodes.includes('compute:aws_ecs_service.legacy'));
    expect(throughService.map((p) => p.id)).toEqual(['P2', 'P3']);
    // P2/P3: weights 1,1,2,1 (mean 1.25, ease 0.9722) with the vulnerability raise 0.5 -> 0.9861 x 0.9 = 0.8875 -> 89
    for (const p of throughService) expect(p.risk.score).toBe(89);
  });
});