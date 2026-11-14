// Generators for the attack-path property tests: security graphs built directly as plain data, so the
// analysis is tested on graphs the parsers would never produce (cycles, self-loops, parallel edges of
// several kinds, conditional edges, unreachable and pinned jewels, jewels that are entry points).
import fc from 'fast-check';
import { EDGE_KINDS, GRAPH_VERSION, type Edge, type EdgeConfidence, type EdgeKind, type Node, type NodeType, type SecurityGraph } from '../../src/index';

export const NUM_RUNS = 200;

/** Large enough that the k limit can never cut a path on the small graphs below. */
export const K_ALL = 5000;

const NODE_TYPES_USED: readonly NodeType[] = ['entry', 'compute', 'identity', 'data', 'secret', 'ai'];
const SENSITIVITIES = [0, 0.5, 0.7, 0.9, 1] as const;
export const FINDING_POOL = ['vuln:EXAMPLE-CVE-0000-0001', 'CVE-2024-1234', 'net:admin-port-open:22', 'net:admin-port-open:3306', 'net:all-ports-open', 'ec2:imdsv1'] as const;

export interface AnalysisCase {
  graph: SecurityGraph;
  /** Node ids pinned as crown jewels (any node but internet). */
  pins: string[];
}

const arbKind = fc.constantFrom<EdgeKind>(...EDGE_KINDS);
const arbWeight = fc.integer({ min: 2, max: 20 }).map((n) => n / 2);
const arbConfidence = fc.constantFrom<EdgeConfidence>('certain', 'conditional');

export function makeNode(id: string, type: NodeType, sensitivity: number, findings: string[], exposure = 0): Node {
  return { id, type, subtype: 'test', name: id, source: { file: 't.tf', line: 1 }, tags: {}, exposure, sensitivity, findings };
}

export function makeEdge(from: string, to: string, kind: EdgeKind, weight: number, confidence: EdgeConfidence): Edge {
  return {
    from,
    to,
    kind,
    technique: `T${kind.length}`,
    weight,
    confidence,
    evidence: { file: 't.tf', line: 1, statement: `${from} ${kind} ${to}` },
    logged: null,
  };
}

export interface CaseShape {
  minNodes: number;
  maxNodes: number;
  minEdges: number;
  maxEdges: number;
  findingPool: readonly string[];
}

/** A graph with `internet` plus minNodes..maxNodes other nodes and minEdges..maxEdges edges (unique on from, to, kind). */
export const arbCase = (shape: CaseShape): fc.Arbitrary<AnalysisCase> =>
  fc.integer({ min: shape.minNodes, max: shape.maxNodes }).chain((n) =>
  fc
    .record({
      types: fc.array(fc.constantFrom(...NODE_TYPES_USED), { minLength: n, maxLength: n }),
      sensitivities: fc.array(fc.constantFrom(...SENSITIVITIES), { minLength: n, maxLength: n }),
      findings: fc.array(fc.array(fc.constantFrom(...shape.findingPool), { maxLength: 3 }), { minLength: n, maxLength: n }),
      exposures: fc.array(fc.constantFrom(0, 0, 0.5, 1), { minLength: n, maxLength: n }),
      edges: fc.uniqueArray(
        fc.record({
          from: fc.integer({ min: 0, max: n }),
          to: fc.integer({ min: 0, max: n }),
          kind: arbKind,
          weight: arbWeight,
          confidence: arbConfidence,
        }),
        { minLength: shape.minEdges, maxLength: shape.maxEdges, selector: (e) => `${e.from}>${e.to}>${e.kind}` },
      ),
      pinFlags: fc.array(fc.boolean(), { minLength: n, maxLength: n }),
    })
    .map(({ types, sensitivities, findings, exposures, edges, pinFlags }) => {
      const ids = ['internet', ...types.map((t, i) => `${t}:t.n${i}`)];
      const nodes: Node[] = [makeNode('internet', 'internet', 0, [], 1)];
      types.forEach((type, i) => nodes.push(makeNode(ids[i + 1] as string, type, sensitivities[i] as number, [...(findings[i] as string[])], exposures[i] as number)));
      const graph: SecurityGraph = {
        version: GRAPH_VERSION,
        nodes,
        edges: edges.map((e) => makeEdge(ids[e.from] as string, ids[e.to] as string, e.kind, e.weight, e.confidence)),
      };
      const pins = ids.slice(1).filter((_, i) => pinFlags[i]);
      return { graph, pins };
    }),
  );

/** 2 to 7 other nodes and 4 to 28 edges: the shape of the attack-path properties. */
export const arbAnalysisCase: fc.Arbitrary<AnalysisCase> = arbCase({ minNodes: 2, maxNodes: 7, minEdges: 4, maxEdges: 28, findingPool: FINDING_POOL });

/** Findings the fix cost rubric reads, next to the ones the risk score reads. */
export const FIX_FINDING_POOL = [...FINDING_POOL, 'iam:admin-equivalent', 'net:service-port-open'] as const;

/**
 * Small graphs for the minimal fix set: at most 12 edges, so at most 12 steps and 4096 subsets for the
 * brute force. Dense enough that most cases have a route from the internet to a jewel.
 */
export const arbFixCase: fc.Arbitrary<AnalysisCase> = arbCase({ minNodes: 2, maxNodes: 6, minEdges: 3, maxEdges: 12, findingPool: FIX_FINDING_POOL });

/** The same graph with nodes and edges in another order (a rotation plus a reversal). */
export function reordered(graph: SecurityGraph, shift: number): SecurityGraph {
  const rotate = <T>(list: readonly T[]): T[] => {
    if (list.length === 0) return [];
    const by = shift % list.length;
    return [...list.slice(by), ...list.slice(0, by)];
  };
  return { ...graph, nodes: rotate(graph.nodes).reverse(), edges: rotate(graph.edges).reverse() };
}

export function withFinding(graph: SecurityGraph, nodeId: string, finding: string): SecurityGraph {
  return { ...graph, nodes: graph.nodes.map((n) => (n.id === nodeId ? { ...n, findings: [...n.findings, finding] } : n)) };
}

export function withoutEdge(graph: SecurityGraph, index: number): SecurityGraph {
  return { ...graph, edges: graph.edges.filter((_, i) => i !== index) };
}

export function withEdgeConfidence(graph: SecurityGraph, index: number, confidence: EdgeConfidence): SecurityGraph {
  return { ...graph, edges: graph.edges.map((e, i) => (i === index ? { ...e, confidence } : e)) };
}
