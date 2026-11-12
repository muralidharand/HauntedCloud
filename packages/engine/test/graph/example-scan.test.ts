import { describe, expect, it } from 'vitest';
import {
  ScanResultSchema,
  SecurityGraphSchema,
  buildExampleGraph,
  buildGraph,
  exampleResources,
  readEdge,
  scan,
  serializeGraph,
} from '../../src/index';
import { ev, res } from '../helpers';

describe('example graph', () => {
  const { graph } = buildExampleGraph();

  it('has 5 nodes and 4 edges and passes the schema', () => {
    expect(graph.nodes).toHaveLength(5);
    expect(graph.edges).toHaveLength(4);
    expect(SecurityGraphSchema.safeParse(graph).success).toBe(true);
  });
  it('is internet -> lb -> ec2 -> role -> bucket with the expected kinds and weights', () => {
    const summary = graph.edges.map((e) => `${e.from} -${e.kind}(${e.weight})-> ${e.to}`).sort();
    expect(summary).toEqual([
      'compute:aws_instance.web -runs-as(1)-> identity:aws_iam_role.web',
      'entry:aws_lb.front -network(1)-> compute:aws_instance.web',
      'identity:aws_iam_role.web -read(1)-> data:aws_s3_bucket.customers',
      'internet -network(1)-> entry:aws_lb.front',
    ]);
  });
  it('has a sensitive bucket', () => {
    expect(graph.nodes.find((n) => n.id === 'data:aws_s3_bucket.customers')!.sensitivity).toBeGreaterThanOrEqual(0.7);
  });
  it('uses only the fixture path and no secrets', () => {
    const json = serializeGraph(graph);
    expect(json).not.toMatch(/AKIA[0-9A-Z]{16}/);
    for (const r of exampleResources) expect(r.source.file).toBe('fixtures/example/main.tf');
  });
  it('matches the JSON snapshot', () => {
    expect(serializeGraph(graph)).toMatchSnapshot();
  });
});

describe('scan()', () => {
  it('returns the same graph as buildGraph and valid metadata', () => {
    const result = scan({ resources: exampleResources });
    expect(result.graph).toEqual(buildGraph(exampleResources).graph);
    expect(result.meta).toEqual({ graphVersion: 1, nodeCount: 5, edgeCount: 4, warnings: [] });
    expect(result.crownJewelPins).toEqual([]);
    expect(ScanResultSchema.safeParse(result).success).toBe(true);
  });
  it('is lenient: returns warnings for dangling targets', () => {
    const result = scan({ resources: [res('a', { relationships: [readEdge('missing', ev())] })] });
    expect(result.graph.edges).toEqual([]);
    expect(result.meta.warnings).toMatchObject([{ code: 'MISSING_TARGET', address: 'a' }]);
  });
  it('resolves pins and requiredAccess to node ids', () => {
    const result = scan({
      resources: exampleResources,
      crownJewelPins: ['aws_instance.web'],
      requiredAccess: [{ from: 'aws_iam_role.web', to: 'aws_s3_bucket.customers', kind: 'read' }],
    });
    expect(result.crownJewelPins).toEqual(['compute:aws_instance.web']);
    expect(result.requiredAccess).toEqual([
      { from: 'identity:aws_iam_role.web', to: 'data:aws_s3_bucket.customers', kind: 'read' },
    ]);
  });
  it('still throws on duplicate addresses and unknown pins', () => {
    expect(() => scan({ resources: [res('x'), res('x')] })).toThrowError(/DUPLICATE_ADDRESS/);
    expect(() => scan({ resources: [], crownJewelPins: ['ghost'] })).toThrowError(/UNKNOWN_PIN/);
  });
  it('rejects invalid options', () => {
    expect(() => scan({ resources: [], options: { kPathsPerJewel: 0 } })).toThrowError(/invalid scan input/);
  });
});
