import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildElements } from './graph-elements';
import { buildStylesheet } from './graph-style';
import { HOUSES } from './houses';
import { loadPlan, type ScanSession } from './load';
import { NODE_TYPES } from './tokens';

function sessionOf(id: string): ScanSession {
  const house = HOUSES.find((h) => h.id === id)!;
  const outcome = loadPlan(house.id, house.plan);
  if (!outcome.ok) throw new Error('fixture failed to load');
  return outcome.session;
}

describe('buildElements', () => {
  for (const house of HOUSES) {
    it(`${house.id}: one element per engine node and edge, nothing dropped`, () => {
      const session = sessionOf(house.id);
      const { nodes, edges } = buildElements(session);
      expect(nodes.map((n) => n.data.id)).toEqual(session.result.graph.nodes.map((n) => n.id));
      expect(edges.length).toBe(session.result.graph.edges.length);
      expect(new Set(edges.map((e) => e.data.id)).size).toBe(edges.length);
    });

    it(`${house.id}: rings come from the engine and flags from its sets`, () => {
      const session = sessionOf(house.id);
      const { nodes, maxRing } = buildElements(session);
      for (const n of nodes) {
        const id = n.data.id as string;
        const hop = session.hops.get(id);
        expect(n.data.ring).toBe(hop ?? maxRing + 1);
        expect(n.data.isEntry).toBe(session.entryPoints.has(id));
        expect(n.data.isJewel).toBe(session.crownJewels.has(id));
      }
      expect(nodes.find((n) => n.data.id === 'internet')!.data.ring).toBe(0);
    });
  }

  it('each edge carries the engine detection result as text, and the stylesheet dots the unlogged ones', () => {
    for (const house of HOUSES) {
      const session = sessionOf(house.id);
      const { edges } = buildElements(session);
      const engine = new Map(session.result.detection.edges.map((d) => [d.key, d.logged]));
      for (const e of edges) {
        const value = engine.get(e.data.id as string);
        expect(e.data.logged, `${house.id} ${String(e.data.id)}`).toBe(value === null ? 'unknown' : value ? 'true' : 'false');
      }
      expect(edges.some((e) => e.data.logged === 'false')).toBe(true);
    }
    const rule = (buildStylesheet() as unknown as Array<{ selector: string; style: Record<string, unknown> }>).find((r) => r.selector === 'edge[logged = "false"]');
    expect(rule?.style).toMatchObject({ 'line-style': 'dotted', width: 3 });
  });

  it('marks exactly the edges of the engine choke point steps and fix set, by their edge ids', () => {
    for (const house of HOUSES) {
      const session = sessionOf(house.id);
      const { edges } = buildElements(session);
      const choke = new Set(session.result.chokePoints.edges.flatMap((s) => s.edgeIds));
      const fixSet = new Set(session.result.minimalFixSet.steps.flatMap((s) => s.edgeIds));
      expect(new Set(edges.filter((e) => e.data.choke).map((e) => e.data.id))).toEqual(choke);
      expect(new Set(edges.filter((e) => e.data.fixSet).map((e) => e.data.id))).toEqual(fixSet);
      expect(choke.size).toBeGreaterThan(0);
    }
  });

  it('flags conditional edges', () => {
    for (const house of HOUSES) {
      const session = sessionOf(house.id);
      const { edges } = buildElements(session);
      const conditional = session.result.graph.edges.filter((e) => e.confidence === 'conditional').length;
      expect(edges.filter((e) => e.data.conditional).length).toBe(conditional);
    }
  });

  it('puts unreachable nodes on the extra outer ring', () => {
    const session = sessionOf('manor');
    const withoutHops: ScanSession = { ...session, hops: new Map([['internet', 0]]) };
    const { nodes, maxRing } = buildElements(withoutHops);
    expect(maxRing).toBe(0);
    for (const n of nodes.filter((x) => x.data.id !== 'internet')) expect(n.data.ring).toBe(1);
  });
});

describe('buildStylesheet', () => {
  const text = JSON.stringify(buildStylesheet());

  it('styles every node type', () => {
    for (const type of NODE_TYPES) expect(text).toContain(`node[type = \\"${type}\\"]`);
  });

  it('styles entry points, crown jewels and conditional edges', () => {
    expect(text).toContain('node[?isEntry]');
    expect(text).toContain('node[?isJewel]');
    expect(text).toContain('edge[?conditional]');
    expect(text).toContain('dashed');
  });

  it('styles choke point edges and the three blast radius hops', () => {
    expect(text).toContain('edge[?choke]');
    for (const ring of [1, 2, 3]) expect(text).toContain(`node.blast-${ring}`);
    expect(text).toContain('data(blastLabel)');
    expect(text).toContain('#FB923C');
    expect(text).toContain('#F87171');
  });

  it('hard-codes no colour: the source file has no hex literal', () => {
    const source = readFileSync(new URL('./graph-style.ts', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
