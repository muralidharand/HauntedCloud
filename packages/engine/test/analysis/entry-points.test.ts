import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scan, terraformPlanSource } from '../../src/index';
import { describeCrownJewels, describeEntryPoints } from '../../src/analysis/entry-points';
import { edge, graph, node } from './graph-helpers';

describe('describeEntryPoints', () => {
  it('is empty without internet edges, and never lists internet', () => {
    expect(describeEntryPoints(graph([node('internet', 'internet'), node('compute:a.b', 'compute')], []))).toEqual([]);
    expect(describeEntryPoints(graph([node('internet', 'internet')], [edge('internet', 'internet')]))).toEqual([]);
  });
  it('lists nodes of any type with the kind, technique and evidence of the internet edge, sorted by id', () => {
    const g = graph(
      [node('internet', 'internet'), node('identity:a.r', 'identity'), node('compute:a.c', 'compute'), node('data:a.d', 'data', 0.9)],
      [edge('internet', 'identity:a.r', 'assume', 2, 'certain', 'T1078.004'), edge('internet', 'compute:a.c', 'network', 1, 'certain', 'T1190'), edge('internet', 'data:a.d', 'read', 1, 'certain', 'T1530')],
    );
    const result = describeEntryPoints(g);
    expect(result.map((e) => [e.node, e.edgeKind])).toEqual([
      ['compute:a.c', 'network'],
      ['data:a.d', 'read'],
      ['identity:a.r', 'assume'],
    ]);
    expect(result[0]).toMatchObject({ confidence: 'certain', techniques: ['T1190'] });
    expect(result[0]?.edges[0]).toMatchObject({ kind: 'network', weight: 1, technique: 'T1190', evidence: { statement: 'internet network compute:a.c' } });
  });
  it('collapses several internet edges to one entry point: lowest weight is primary, all are listed', () => {
    const g = graph(
      [node('internet', 'internet'), node('compute:a.c', 'compute')],
      [edge('internet', 'compute:a.c', 'invoke', 2, 'certain', 'T1648'), edge('internet', 'compute:a.c', 'network', 1, 'certain', 'T1190')],
    );
    const result = describeEntryPoints(g);
    expect(result).toHaveLength(1);
    expect(result[0]?.edgeKind).toBe('network');
    expect(result[0]?.edges.map((e) => e.kind)).toEqual(['network', 'invoke']);
    expect(result[0]?.techniques).toEqual(['T1190', 'T1648']);
  });
  it('a conditional internet edge gives a conditional entry point, but certain wins when any edge is certain', () => {
    const only = graph([node('internet', 'internet'), node('compute:a.c', 'compute')], [edge('internet', 'compute:a.c', 'network', 1, 'conditional')]);
    expect(describeEntryPoints(only)[0]?.confidence).toBe('conditional');
    const mixed = graph([node('internet', 'internet'), node('compute:a.c', 'compute')], [edge('internet', 'compute:a.c', 'network', 1, 'conditional'), edge('internet', 'compute:a.c', 'invoke', 2)]);
    expect(describeEntryPoints(mixed)[0]?.confidence).toBe('certain');
  });
  it('only edges that start at internet make an entry point', () => {
    const g = graph([node('internet', 'internet'), node('compute:a.c', 'compute'), node('data:a.d', 'data', 0.9)], [edge('internet', 'compute:a.c'), edge('compute:a.c', 'data:a.d', 'read')]);
    expect(describeEntryPoints(g).map((e) => e.node)).toEqual(['compute:a.c']);
  });
});

describe('describeCrownJewels', () => {
  const nodes = [
    node('internet', 'internet'),
    node('data:a.pii', 'data', 0.9),
    node('data:a.prod', 'data', 0.5),
    node('data:a.edge', 'data', 0.7),
    node('secret:a.s', 'secret', 0.9),
    node('compute:a.db', 'compute', 0),
    node('identity:a.r', 'identity', 0.9),
  ];
  it('marks data and secret nodes at or above the threshold with reason sensitivity, sorted', () => {
    const result = describeCrownJewels(graph(nodes, []));
    expect(result.map((j) => [j.node, j.reason, j.sensitivity])).toEqual([
      ['data:a.edge', 'sensitivity', 0.7],
      ['data:a.pii', 'sensitivity', 0.9],
      ['secret:a.s', 'sensitivity', 0.9],
    ]);
  });
  it('a node below the threshold (prod, 0.5) is not a jewel; a non-data node is not one either, whatever its sensitivity', () => {
    const ids = describeCrownJewels(graph(nodes, [])).map((j) => j.node);
    expect(ids).not.toContain('data:a.prod');
    expect(ids).not.toContain('identity:a.r');
  });
  it('a pin makes any node a jewel (reason pin), and pin + sensitivity gives both', () => {
    const result = describeCrownJewels(graph(nodes, []), ['compute:a.db', 'data:a.pii', 'data:a.prod']);
    const byId = new Map(result.map((j) => [j.node, j]));
    expect(byId.get('compute:a.db')).toMatchObject({ reason: 'pin', sensitivity: 0 });
    expect(byId.get('data:a.pii')?.reason).toBe('both');
    expect(byId.get('data:a.prod')?.reason).toBe('pin');
    expect(byId.get('data:a.edge')?.reason).toBe('sensitivity');
  });
  it('ignores pins that are not in the graph and never lists internet', () => {
    const result = describeCrownJewels(graph(nodes, []), ['data:missing.x', 'internet']);
    expect(result.map((j) => j.node)).not.toContain('data:missing.x');
    expect(result.map((j) => j.node)).not.toContain('internet');
  });
});

describe('haunted houses: entry points and crown jewels equal the answer keys', () => {
  const dir = fileURLToPath(new URL('../../../../fixtures/haunted-houses/', import.meta.url));
  const houses = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const house of houses) {
    it(`${house}`, () => {
      const key = JSON.parse(readFileSync(`${dir}${house}/expected.json`, 'utf8')) as {
        entryPoints: Array<{ node: string; edgeKind: string }>;
        crownJewels: string[];
      };
      const loaded = terraformPlanSource.load({ files: [{ name: `${house}/plan.json`, content: readFileSync(`${dir}${house}/plan.json`, 'utf8') }] });
      const { graph: g, crownJewelPins } = scan({ resources: loaded.resources });
      expect(describeEntryPoints(g).map((e) => ({ node: e.node, edgeKind: e.edgeKind }))).toEqual(key.entryPoints);
      expect(describeCrownJewels(g, crownJewelPins).map((j) => j.node)).toEqual(key.crownJewels);
    });
  }
});