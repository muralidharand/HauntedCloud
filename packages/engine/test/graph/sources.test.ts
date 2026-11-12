import { describe, expect, it } from 'vitest';
import { buildGraph, inMemorySource, mergeSources } from '../../src/index';
import { res } from '../helpers';

describe('mergeSources', () => {
  it('concatenates in input order and keeps every resource', () => {
    const merged = mergeSources([
      { sourceId: 'a', resources: [res('x'), res('y')], errors: [] },
      { sourceId: 'b', resources: [res('z')], errors: [{ source: 'b', message: 'warn' }] },
    ]);
    expect(merged.resources.map((r) => r.address)).toEqual(['x', 'y', 'z']);
    expect(merged.errors).toEqual([{ source: 'b', message: 'warn' }]);
  });
  it('reports a collision naming the address and both sources, and drops nothing', () => {
    const merged = mergeSources([
      { sourceId: 'plan', resources: [res('aws_s3_bucket.logs')], errors: [] },
      { sourceId: 'cfn', resources: [res('aws_s3_bucket.logs')], errors: [] },
    ]);
    expect(merged.resources).toHaveLength(2);
    expect(merged.errors).toHaveLength(1);
    expect(merged.errors[0]!.message).toContain('aws_s3_bucket.logs');
    expect(merged.errors[0]!.message).toContain('plan');
    expect(merged.errors[0]!.message).toContain('cfn');
  });
  it('reports collisions inside one source and with default source ids', () => {
    const merged = mergeSources([{ resources: [res('x'), res('x')], errors: [] }]);
    expect(merged.errors).toHaveLength(1);
    expect(merged.errors[0]!.message).toContain('source-0');
  });
  it('lets the builder reject the collision with DUPLICATE_ADDRESS', () => {
    const merged = mergeSources([
      { resources: [res('x')], errors: [] },
      { resources: [res('x')], errors: [] },
    ]);
    expect(() => buildGraph(merged.resources)).toThrowError(/DUPLICATE_ADDRESS/);
  });
  it('accepts prefixed addresses from different stacks', () => {
    const merged = mergeSources([
      { resources: [res('prod/aws_s3_bucket.logs')], errors: [] },
      { resources: [res('dev/aws_s3_bucket.logs')], errors: [] },
    ]);
    expect(merged.errors).toEqual([]);
    expect(buildGraph(merged.resources).graph.nodes).toHaveLength(3);
  });
});

describe('inMemorySource', () => {
  it('returns its resources', async () => {
    const src = inMemorySource([res('x')]);
    expect(src.id).toBe('in-memory');
    const out = await src.load();
    expect(out.resources.map((r) => r.address)).toEqual(['x']);
    expect(out.errors).toEqual([]);
  });
});
