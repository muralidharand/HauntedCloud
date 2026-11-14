import { describe, expect, it } from 'vitest';
import { CONDITIONAL_PENALTY } from '../../src/index';
import { collapseEdges, effectiveWeight } from '../../src/analysis/collapse';
import { edge, graph, node } from './graph-helpers';

const two = [node('internet', 'internet'), node('data:a.b', 'data', 0.9), node('identity:a.r', 'identity')];

describe('effectiveWeight', () => {
  it('is the stored weight for a certain edge and weight + CONDITIONAL_PENALTY for a conditional one', () => {
    expect(effectiveWeight(edge('a', 'b', 'read', 3))).toBe(3);
    expect(effectiveWeight(edge('a', 'b', 'read', 3, 'conditional'))).toBe(3 + CONDITIONAL_PENALTY);
    expect(CONDITIONAL_PENALTY).toBe(1);
  });
  it('does not change the stored weight', () => {
    const e = edge('a', 'b', 'read', 3, 'conditional');
    effectiveWeight(e);
    expect(e.weight).toBe(3);
  });
});

describe('collapseEdges', () => {
  it('collapses read + write between one pair into one step with read as primary (equal weight, kind order)', () => {
    const c = collapseEdges(graph(two, [edge('identity:a.r', 'data:a.b', 'write'), edge('identity:a.r', 'data:a.b', 'read')]));
    const step = c.step('identity:a.r', 'data:a.b');
    expect(step?.edges.map((e) => e.kind)).toEqual(['read', 'write']);
    expect(step?.primary.kind).toBe('read');
    expect(c.out.get('identity:a.r')).toHaveLength(1);
  });
  it('the lower effective weight is primary, whatever the kind order', () => {
    const c = collapseEdges(graph(two, [edge('identity:a.r', 'data:a.b', 'read', 3), edge('identity:a.r', 'data:a.b', 'write', 1)]));
    expect(c.step('identity:a.r', 'data:a.b')?.primary.kind).toBe('write');
    expect(c.step('identity:a.r', 'data:a.b')?.searchWeight).toBe(1);
  });
  it('a conditional edge ranks one harder: conditional w1 (eff 2) loses to certain w2', () => {
    const c = collapseEdges(graph(two, [edge('identity:a.r', 'data:a.b', 'read', 1, 'conditional'), edge('identity:a.r', 'data:a.b', 'write', 2)]));
    const step = c.step('identity:a.r', 'data:a.b');
    expect(step?.edges.map((e) => e.kind)).toEqual(['read', 'write']); // tie at 2: kind order
    expect(step?.primary.kind).toBe('read');
    expect(step?.searchWeight).toBe(2);
    expect(step?.primary.weight).toBe(1); // stored weight unchanged
  });
  it('the step is certain when ANY edge is certain, conditional when all are', () => {
    const mixed = collapseEdges(graph(two, [edge('identity:a.r', 'data:a.b', 'read', 1, 'conditional'), edge('identity:a.r', 'data:a.b', 'write', 5)]));
    expect(mixed.step('identity:a.r', 'data:a.b')?.confidence).toBe('certain');
    const allConditional = collapseEdges(graph(two, [edge('identity:a.r', 'data:a.b', 'read', 1, 'conditional'), edge('identity:a.r', 'data:a.b', 'write', 1, 'conditional')]));
    expect(allConditional.step('identity:a.r', 'data:a.b')?.confidence).toBe('conditional');
  });
  it('drops self-loops and edges with unknown endpoints', () => {
    const c = collapseEdges(graph(two, [edge('identity:a.r', 'identity:a.r', 'escalate'), edge('identity:a.r', 'data:missing.x', 'read'), edge('missing:a.b', 'data:a.b', 'read')]));
    expect(c.out.size).toBe(0);
    expect(c.step('identity:a.r', 'identity:a.r')).toBeUndefined();
  });
  it('keeps opposite directions as separate steps and sorts successors by node id', () => {
    const nodes = [node('internet', 'internet'), node('compute:a.z', 'compute'), node('compute:a.a', 'compute')];
    const c = collapseEdges(graph(nodes, [edge('internet', 'compute:a.z'), edge('internet', 'compute:a.a'), edge('compute:a.a', 'internet')]));
    expect(c.out.get('internet')?.map((s) => s.to)).toEqual(['compute:a.a', 'compute:a.z']);
    expect(c.step('compute:a.a', 'internet')).toBeDefined();
    expect(c.nodes).toEqual(['compute:a.a', 'compute:a.z', 'internet']);
  });
  it('does not change which node pairs are connected', () => {
    const edges = [edge('internet', 'identity:a.r', 'assume'), edge('internet', 'identity:a.r', 'network'), edge('identity:a.r', 'data:a.b', 'read'), edge('identity:a.r', 'data:a.b', 'write')];
    const c = collapseEdges(graph(two, edges));
    const pairs = new Set(edges.map((e) => `${e.from}>${e.to}`));
    const steps = [...c.out.values()].flat().map((s) => `${s.from}>${s.to}`);
    expect(new Set(steps)).toEqual(pairs);
    expect(steps).toHaveLength(pairs.size);
  });
  it('is independent of the edge input order', () => {
    const edges = [edge('internet', 'identity:a.r', 'assume', 2), edge('internet', 'identity:a.r', 'network', 1), edge('identity:a.r', 'data:a.b', 'write'), edge('identity:a.r', 'data:a.b', 'read')];
    const a = collapseEdges(graph(two, edges));
    const b = collapseEdges(graph([...two].reverse(), [...edges].reverse()));
    expect(JSON.stringify([...a.out.entries()])).toBe(JSON.stringify([...b.out.entries()]));
    expect(a.nodes).toEqual(b.nodes);
  });
});
