// Small graph builders for the analysis tests (plain data, no parser involved).
import { GRAPH_VERSION, type Edge, type EdgeKind, type Node, type NodeType, type SecurityGraph } from '../../src/index';

export const node = (id: string, type: NodeType, sensitivity = 0, findings: string[] = []): Node => ({
  id,
  type,
  subtype: 'test',
  name: id,
  source: { file: 'test.tf', line: 1 },
  tags: {},
  exposure: 0,
  sensitivity,
  findings,
});

export const edge = (
  from: string,
  to: string,
  kind: EdgeKind = 'network',
  weight = 1,
  confidence: Edge['confidence'] = 'certain',
  technique = 'T0000',
): Edge => ({
  from,
  to,
  kind,
  technique,
  weight,
  confidence,
  evidence: { file: 'test.tf', line: 1, statement: `${from} ${kind} ${to}` },
  logged: null,
});

export const graph = (nodes: Node[], edges: Edge[]): SecurityGraph => ({ version: GRAPH_VERSION, nodes, edges });
