import { describe, expect, it } from 'vitest';
import {
  EDGE_KINDS,
  EdgeSchema,
  EvidenceSchema,
  NODE_TYPES,
  NodeSchema,
  NormalizedRelationshipSchema,
  NormalizedResourceSchema,
  SecurityGraphSchema,
} from '../../src/index';

const validNode = {
  id: 'data:a',
  type: 'data',
  subtype: 'aws_s3_bucket',
  name: 'a',
  source: { file: 'x.tf', line: 1 },
  tags: { env: 'prod' },
  exposure: 0.5,
  sensitivity: 0.5,
  findings: ['f'],
};
const validEdge = {
  from: 'a',
  to: 'b',
  kind: 'read',
  technique: 'T1530',
  weight: 1,
  evidence: { file: 'x.tf', line: 1, statement: 's' },
  logged: null,
};

describe('vocabulary', () => {
  it('has exactly the node types and edge kinds from graph-model.md', () => {
    expect([...NODE_TYPES]).toEqual(['internet', 'entry', 'compute', 'identity', 'policy', 'data', 'secret', 'ai', 'logging']);
    expect([...EDGE_KINDS]).toEqual([
      'network', 'runs-as', 'assume', 'pass-role', 'escalate', 'read', 'write', 'invoke', 'credential', 'prompt',
    ]);
  });
});

describe('NodeSchema', () => {
  it('accepts a valid node, and sensitivity on every node type', () => {
    expect(NodeSchema.safeParse(validNode).success).toBe(true);
    for (const type of NODE_TYPES) {
      expect(NodeSchema.safeParse({ ...validNode, type, sensitivity: 0.8 }).success).toBe(true);
    }
  });
  it.each([
    ['exposure below 0', { exposure: -0.1 }],
    ['exposure above 1', { exposure: 1.1 }],
    ['sensitivity below 0', { sensitivity: -1 }],
    ['sensitivity above 1', { sensitivity: 2 }],
    ['NaN exposure', { exposure: NaN }],
    ['unknown type', { type: 'ghost' }],
    ['non-string tag', { tags: { a: 1 } }],
    ['non-array findings', { findings: 'x' }],
    ['negative line', { source: { file: 'x', line: -1 } }],
    ['extra key', { extra: 1 }],
  ])('rejects %s', (_name, patch) => {
    expect(NodeSchema.safeParse({ ...validNode, ...patch }).success).toBe(false);
  });
  it('accepts line 0 (unknown line)', () => {
    expect(NodeSchema.safeParse({ ...validNode, source: { file: '', line: 0 } }).success).toBe(true);
  });
});

describe('EdgeSchema / EvidenceSchema', () => {
  it('accepts a valid edge with logged true, false or null', () => {
    for (const logged of [true, false, null]) {
      expect(EdgeSchema.safeParse({ ...validEdge, logged }).success).toBe(true);
    }
  });
  it.each([
    ['weight 0', { weight: 0 }],
    ['negative weight', { weight: -1 }],
    ['NaN weight', { weight: NaN }],
    ['Infinity weight', { weight: Infinity }],
    ['weight above 10', { weight: 10.5 }],
    ['unknown kind', { kind: 'teleport' }],
    ['logged undefined', { logged: undefined }],
    ['logged string', { logged: 'yes' }],
    ['missing evidence', { evidence: undefined }],
  ])('rejects %s', (_name, patch) => {
    expect(EdgeSchema.safeParse({ ...validEdge, ...patch }).success).toBe(false);
  });
  it('accepts weight 10', () => {
    expect(EdgeSchema.safeParse({ ...validEdge, weight: 10 }).success).toBe(true);
  });
  it('requires exactly file, line, statement on evidence', () => {
    expect(EvidenceSchema.safeParse({ file: 'a', line: 1 }).success).toBe(false);
    expect(EvidenceSchema.safeParse({ file: 'a', line: 1, statement: 's', x: 1 }).success).toBe(false);
  });
});

describe('SecurityGraphSchema / NormalizedResourceSchema', () => {
  it('only accepts version 1', () => {
    expect(SecurityGraphSchema.safeParse({ version: 2, nodes: [], edges: [] }).success).toBe(false);
    expect(SecurityGraphSchema.safeParse({ version: 1, nodes: [], edges: [] }).success).toBe(true);
  });
  it('rejects a resource of type internet', () => {
    const r = { address: 'x', type: 'internet', subtype: 's', name: 'n', source: { file: 'f', line: 1 } };
    expect(NormalizedResourceSchema.safeParse(r).success).toBe(false);
  });
});

describe('EdgeSchema confidence', () => {
  it('accepts certain and conditional', () => {
    for (const confidence of ['certain', 'conditional']) {
      const r = EdgeSchema.safeParse({ ...validEdge, confidence });
      expect(r.success).toBe(true);
      if (r.success) expect(r.data.confidence).toBe(confidence);
    }
  });
  it('defaults to certain when absent (JSON written before the field existed)', () => {
    const r = EdgeSchema.safeParse(validEdge);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.confidence).toBe('certain');
  });
  it.each([['maybe'], [''], [null], [1], [true]])('rejects confidence %j', (confidence) => {
    expect(EdgeSchema.safeParse({ ...validEdge, confidence }).success).toBe(false);
  });
  it('is optional on a relationship and rejects unknown values there', () => {
    const rel = { to: 'b', kind: 'read', evidence: { file: 'x.tf', line: 1, statement: 's' } };
    expect(NormalizedRelationshipSchema.safeParse(rel).success).toBe(true);
    expect(NormalizedRelationshipSchema.safeParse({ ...rel, confidence: 'conditional' }).success).toBe(true);
    expect(NormalizedRelationshipSchema.safeParse({ ...rel, confidence: 'maybe' }).success).toBe(false);
  });
});
