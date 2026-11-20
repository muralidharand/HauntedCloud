/**
 * Canonical JSON serialization and graphology conversion.
 * No Node-only APIs: this runs in the browser and in Node.
 */
import { MultiDirectedGraph } from 'graphology';
import { GraphParseError } from './errors';
import { compareStrings } from './ids';
import { GRAPH_VERSION, SecurityGraphSchema, type Edge, type Node, type SecurityGraph } from './model';

export type GraphologyGraph = MultiDirectedGraph<Node, Edge>;

export function edgeKey(e: Pick<Edge, 'from' | 'kind' | 'to'>): string {
  return `${e.from}|${e.kind}|${e.to}`;
}

function compareEdges(a: Edge, b: Edge): number {
  return compareStrings(a.from, b.from) || compareStrings(a.to, b.to) || compareStrings(a.kind, b.kind);
}

function sortTags(tags: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.keys(tags).sort(compareStrings).map((k) => [k, tags[k] as string]));
}

/** Rebuild a node with a fixed key order and sorted tags. */
function canonicalNode(n: Node): Node {
  return {
    id: n.id,
    type: n.type,
    subtype: n.subtype,
    name: n.name,
    source: { file: n.source.file, line: n.source.line },
    tags: sortTags(n.tags),
    exposure: n.exposure,
    sensitivity: n.sensitivity,
    findings: [...n.findings],
    ...(n.decoy === true ? { decoy: true as const } : {}),
  };
}

/** Rebuild an edge with a fixed key order. */
function canonicalEdge(e: Edge): Edge {
  return {
    from: e.from,
    to: e.to,
    kind: e.kind,
    technique: e.technique,
    weight: e.weight,
    confidence: e.confidence,
    evidence: { file: e.evidence.file, line: e.evidence.line, statement: e.evidence.statement },
    logged: e.logged,
  };
}

/** Sort nodes and edges and fix key order. Idempotent. */
export function canonicalize(g: SecurityGraph): SecurityGraph {
  return {
    version: g.version,
    nodes: g.nodes.map(canonicalNode).sort((a, b) => compareStrings(a.id, b.id)),
    edges: g.edges.map(canonicalEdge).sort(compareEdges),
  };
}

/** Canonical JSON: sorted nodes and edges, fixed key order, 2-space indent, trailing newline. */
export function serializeGraph(g: SecurityGraph): string {
  return JSON.stringify(canonicalize(g), null, 2) + '\n';
}

function formatIssues(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string {
  return issues.map((i) => `${i.path.length ? i.path.map(String).join('.') : '(root)'}: ${i.message}`).join('; ');
}

/** Parse and validate JSON. Returns the graph in canonical order. */
export function deserializeGraph(json: string): SecurityGraph {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    throw new GraphParseError('INVALID_JSON', err instanceof Error ? err.message : String(err));
  }

  if (typeof raw === 'object' && raw !== null && 'version' in raw) {
    const version = (raw as { version: unknown }).version;
    if (version !== GRAPH_VERSION) {
      throw new GraphParseError(
        'UNSUPPORTED_VERSION',
        `graph version ${JSON.stringify(version)} is not supported (expected ${GRAPH_VERSION})`,
      );
    }
  }

  const parsed = SecurityGraphSchema.safeParse(raw);
  if (!parsed.success) {
    throw new GraphParseError('SCHEMA', formatIssues(parsed.error.issues));
  }
  const graph = parsed.data;

  const ids = new Set<string>();
  for (const [i, node] of graph.nodes.entries()) {
    if (ids.has(node.id)) {
      throw new GraphParseError('DUPLICATE_NODE', `nodes.${i}.id: duplicate node id "${node.id}"`);
    }
    ids.add(node.id);
  }

  const keys = new Set<string>();
  for (const [i, edge] of graph.edges.entries()) {
    for (const end of ['from', 'to'] as const) {
      if (!ids.has(edge[end])) {
        throw new GraphParseError(
          'DANGLING_EDGE',
          `edges.${i}.${end}: edge ${edge.from} -[${edge.kind}]-> ${edge.to} references unknown node "${edge[end]}"`,
        );
      }
    }
    const key = edgeKey(edge);
    if (keys.has(key)) {
      throw new GraphParseError('SCHEMA', `edges.${i}: duplicate edge ${edge.from} -[${edge.kind}]-> ${edge.to}`);
    }
    keys.add(key);
  }

  return canonicalize(graph);
}

/** Build a graphology directed multigraph (key `${from}|${kind}|${to}`) in sorted order. */
export function toGraphology(g: SecurityGraph): GraphologyGraph {
  const c = canonicalize(g);
  const graph: GraphologyGraph = new MultiDirectedGraph<Node, Edge>({ allowSelfLoops: true });
  for (const node of c.nodes) graph.addNode(node.id, node);
  for (const edge of c.edges) graph.addDirectedEdgeWithKey(edgeKey(edge), edge.from, edge.to, edge);
  return graph;
}

/** Read a graphology graph back into plain canonical data. */
export function fromGraphology(graph: GraphologyGraph): SecurityGraph {
  const nodes: Node[] = [];
  graph.forEachNode((_id, attrs) => {
    nodes.push(attrs);
  });
  const edges: Edge[] = [];
  graph.forEachEdge((_key, attrs) => {
    edges.push(attrs);
  });
  return canonicalize({ version: GRAPH_VERSION, nodes, edges });
}
