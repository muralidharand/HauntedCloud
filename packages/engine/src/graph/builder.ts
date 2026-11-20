/**
 * GraphBuilder: NormalizedResource[] -> SecurityGraph (plain, canonical) + graphology view.
 *
 * Pure and deterministic: the result depends only on the SET of resources
 * (and on the multiset of relationships), never on input order.
 * No Node-only APIs. Depends on NormalizedResource only, never on a ResourceSource.
 */
import { GraphBuildError } from './errors';
import { compareStrings, INTERNET_ID, looksLikeNodeId, nodeId } from './ids';
import {
  EdgeSchema,
  GRAPH_VERSION,
  NodeSchema,
  NormalizedRelationshipSchema,
  NormalizedResourceSchema,
  RequiredAccessSchema,
  type BuildWarning,
  type Edge,
  type EdgeKind,
  type Node,
  type NormalizedRelationship,
  type NormalizedResource,
  type RequiredAccess,
  type SecurityGraph,
} from './model';
import { edgeKey, toGraphology, canonicalize, type GraphologyGraph } from './serialize';
import { DEFAULT_TECHNIQUES } from './techniques';
import { defaultWeight } from './weights';

export interface BuildOptions {
  /** Node ids or resource addresses. */
  crownJewelPins?: readonly string[];
  /** `from` and `to` may be node ids or resource addresses. */
  requiredAccess?: readonly RequiredAccess[];
  /** Default true. When false, relationships with a missing target are skipped with a warning. */
  strict?: boolean;
}

export interface BuildResult {
  /** Canonical plain data. */
  graph: SecurityGraph;
  /** graphology view of `graph`. */
  g: GraphologyGraph;
  /** Resolved node ids, sorted and de-duplicated. */
  crownJewelPins: string[];
  /** Resolved node ids, sorted and de-duplicated. */
  requiredAccess: RequiredAccess[];
  /** Always [] in strict mode. */
  warnings: BuildWarning[];
}

type ParsedResource = ReturnType<typeof NormalizedResourceSchema.parse>;
type ParsedRelationship = ReturnType<typeof NormalizedRelationshipSchema.parse>;

interface PendingEdge {
  /** Declaring resource address, or INTERNET_ID. */
  fromAddress: string;
  rel: ParsedRelationship;
}

function describe(address: string): string {
  return `resource "${address}"`;
}

function issuesToString(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string {
  return issues.map((i) => `${i.path.length ? i.path.map(String).join('.') : '(root)'}: ${i.message}`).join('; ');
}

function compareEvidence(a: Edge['evidence'], b: Edge['evidence']): number {
  return compareStrings(a.file, b.file) || a.line - b.line || compareStrings(a.statement, b.statement);
}

/** Total order used to pick one edge among duplicates: lowest weight wins, ties broken by content. */
function compareCandidates(a: Edge, b: Edge): number {
  return (
    a.weight - b.weight ||
    compareEvidence(a.evidence, b.evidence) ||
    compareStrings(a.technique, b.technique) ||
    compareStrings(String(a.logged), String(b.logged)) ||
    compareStrings(a.confidence, b.confidence)
  );
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareStrings);
}

function sortTags(tags: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.keys(tags).sort(compareStrings).map((k) => [k, tags[k] as string]));
}

export class GraphBuilder {
  private readonly resources: NormalizedResource[] = [];
  private readonly links: Array<{ from: string; rel: NormalizedRelationship }> = [];

  addResource(resource: NormalizedResource): this {
    this.resources.push(resource);
    return this;
  }

  addResources(resources: readonly NormalizedResource[]): this {
    for (const r of resources) this.addResource(r);
    return this;
  }

  /** Add a relationship by address, independently of the declaring resource. */
  link(fromAddress: string, rel: NormalizedRelationship): this {
    this.links.push({ from: fromAddress, rel });
    return this;
  }

  build(options: BuildOptions = {}): BuildResult {
    const strict = options.strict ?? true;

    // 1. Validate resources and addresses.
    const parsed: ParsedResource[] = [];
    const byAddress = new Map<string, ParsedResource>();
    for (const input of this.resources) {
      const result = NormalizedResourceSchema.safeParse(input);
      if (!result.success) {
        const addr = typeof (input as { address?: unknown })?.address === 'string' ? (input as { address: string }).address : '(unknown)';
        throw new GraphBuildError('INVALID_RESOURCE', `${describe(addr)}: ${issuesToString(result.error.issues)}`);
      }
      const r = result.data;
      if (r.address === INTERNET_ID) {
        throw new GraphBuildError('RESERVED_ADDRESS', `address "${INTERNET_ID}" is reserved for the virtual internet node`);
      }
      if (looksLikeNodeId(r.address)) {
        throw new GraphBuildError(
          'INVALID_RESOURCE',
          `${describe(r.address)}: address looks like a node id (starts with "<nodeType>:")`,
        );
      }
      if (byAddress.has(r.address)) {
        throw new GraphBuildError('DUPLICATE_ADDRESS', `duplicate address "${r.address}"`);
      }
      byAddress.set(r.address, r);
      parsed.push(r);
    }

    // 2. Nodes (with defaults, normalized tags/findings), plus the virtual internet node.
    const nodes: Node[] = [];
    const idByAddress = new Map<string, string>();
    for (const r of parsed) {
      const node = {
        id: nodeId(r.type, r.address),
        type: r.type,
        subtype: r.subtype,
        name: r.name,
        source: { file: r.source.file, line: r.source.line },
        tags: sortTags(r.tags ?? {}),
        exposure: r.exposure ?? 0,
        sensitivity: r.sensitivity ?? 0,
        findings: sortedUnique(r.findings ?? []),
        ...(r.decoy === true ? { decoy: true as const } : {}),
      };
      const check = NodeSchema.safeParse(node);
      if (!check.success) {
        throw new GraphBuildError('INVALID_RESOURCE', `${describe(r.address)}: ${issuesToString(check.error.issues)}`);
      }
      nodes.push(check.data);
      idByAddress.set(r.address, check.data.id);
    }
    nodes.push({
      id: INTERNET_ID,
      type: 'internet',
      subtype: 'internet',
      name: 'Internet',
      source: { file: '', line: 0 },
      tags: {},
      exposure: 1,
      sensitivity: 0,
      findings: [],
    });

    // 3. Collect relationships: declared, fromInternet, and link().
    const pending: PendingEdge[] = [];
    for (const r of parsed) {
      for (const rel of r.relationships) pending.push({ fromAddress: r.address, rel });
      for (const inbound of r.fromInternet) {
        pending.push({ fromAddress: INTERNET_ID, rel: { ...inbound, to: r.address } });
      }
    }
    for (const { from, rel } of this.links) {
      if (!byAddress.has(from)) {
        throw new GraphBuildError('MISSING_TARGET', `link() source ${describe(from)} is not defined`);
      }
      const result = NormalizedRelationshipSchema.safeParse(rel);
      if (!result.success) {
        throw new GraphBuildError('INVALID_RESOURCE', `${describe(from)}: link(): ${issuesToString(result.error.issues)}`);
      }
      pending.push({ fromAddress: from, rel: result.data });
    }

    // 4. Resolve targets, apply defaults, validate, merge duplicates.
    const warnings: BuildWarning[] = [];
    const best = new Map<string, Edge>();
    /** Keys of (from, to, kind) for which at least one duplicate is `certain`. */
    const hasCertain = new Set<string>();
    for (const { fromAddress, rel } of pending) {
      const toId = idByAddress.get(rel.to);
      if (toId === undefined) {
        const message = `${describe(fromAddress)} has a "${rel.kind}" relationship to unknown target "${rel.to}"`;
        if (strict) throw new GraphBuildError('MISSING_TARGET', message);
        warnings.push({ code: 'MISSING_TARGET', address: fromAddress, message });
        continue;
      }
      const fromId = fromAddress === INTERNET_ID ? INTERNET_ID : (idByAddress.get(fromAddress) as string);

      // A decoy has no outgoing edge (decoys.md): an error in strict mode, a skipped edge with a warning otherwise.
      if (byAddress.get(fromAddress)?.decoy === true) {
        const message = `${describe(fromAddress)} is a decoy and cannot have a "${rel.kind}" relationship to "${rel.to}"`;
        if (strict) throw new GraphBuildError('INVALID_RESOURCE', message);
        warnings.push({ code: 'DECOY_EDGE', address: fromAddress, message });
        continue;
      }

      const weight = rel.weight ?? defaultWeight(rel.kind);
      if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0 || weight > 10) {
        throw new GraphBuildError(
          'INVALID_WEIGHT',
          `${describe(fromAddress)} relationship "${rel.kind}" -> "${rel.to}": weight ${String(weight)} must be a finite number > 0 and <= 10`,
        );
      }

      const edgeCheck = EdgeSchema.safeParse({
        from: fromId,
        to: toId,
        kind: rel.kind as EdgeKind,
        technique: rel.technique ?? DEFAULT_TECHNIQUES[rel.kind],
        weight,
        confidence: rel.confidence ?? 'certain',
        evidence: rel.evidence,
        logged: rel.logged ?? null,
      });
      if (!edgeCheck.success) {
        throw new GraphBuildError(
          'INVALID_RESOURCE',
          `${describe(fromAddress)} relationship "${rel.kind}" -> "${rel.to}": ${issuesToString(edgeCheck.error.issues)}`,
        );
      }
      const edge = edgeCheck.data;
      const key = edgeKey(edge);
      if (edge.confidence === 'certain') hasCertain.add(key);
      const existing = best.get(key);
      if (existing === undefined || compareCandidates(edge, existing) < 0) best.set(key, edge);
    }

    // Merged confidence: `certain` if any duplicate is certain (independent of input order).
    const merged = [...best.entries()].map(([key, edge]): Edge => ({
      ...edge,
      confidence: hasCertain.has(key) ? 'certain' : 'conditional',
    }));

    // 5. Canonical, sorted graph.
    const graph = canonicalize({ version: GRAPH_VERSION, nodes, edges: merged });

    // 6. Resolve pins and requiredAccess (explicit user input: errors in both modes).
    const nodeIds = new Set(graph.nodes.map((n) => n.id));
    const resolveRef = (value: string): string | undefined => {
      if (nodeIds.has(value)) return value;
      return idByAddress.get(value);
    };

    const pins: string[] = [];
    for (const pin of options.crownJewelPins ?? []) {
      const id = resolveRef(pin);
      if (id === undefined) {
        throw new GraphBuildError('UNKNOWN_PIN', `crown jewel pin "${pin}" is neither a node id nor a resource address`);
      }
      // A decoy is never a crown jewel, even pinned: the pin is ignored with a warning.
      if (graph.nodes.find((n) => n.id === id)?.decoy === true) {
        warnings.push({ code: 'DECOY_PIN', address: pin, message: `crown jewel pin "${pin}" names a decoy and was ignored` });
        continue;
      }
      pins.push(id);
    }

    const access = new Map<string, RequiredAccess>();
    for (const entry of options.requiredAccess ?? []) {
      const check = RequiredAccessSchema.safeParse(entry);
      if (!check.success) {
        throw new GraphBuildError('UNKNOWN_REQUIRED_ACCESS', `requiredAccess entry: ${issuesToString(check.error.issues)}`);
      }
      const from = resolveRef(check.data.from);
      const to = resolveRef(check.data.to);
      if (from === undefined || to === undefined) {
        throw new GraphBuildError(
          'UNKNOWN_REQUIRED_ACCESS',
          `requiredAccess ${check.data.from} -[${check.data.kind}]-> ${check.data.to}: "${from === undefined ? check.data.from : check.data.to}" is neither a node id nor a resource address`,
        );
      }
      const resolved: RequiredAccess = { from, to, kind: check.data.kind };
      access.set(edgeKey(resolved), resolved);
    }
    const requiredAccess = [...access.values()].sort(
      (a, b) => compareStrings(a.from, b.from) || compareStrings(a.to, b.to) || compareStrings(a.kind, b.kind),
    );

    warnings.sort(
      (a, b) => compareStrings(a.code, b.code) || compareStrings(a.address, b.address) || compareStrings(a.message, b.message),
    );

    return {
      graph,
      g: toGraphology(graph),
      crownJewelPins: sortedUnique(pins),
      requiredAccess,
      warnings,
    };
  }
}

export function buildGraph(resources: readonly NormalizedResource[], options?: BuildOptions): BuildResult {
  return new GraphBuilder().addResources(resources).build(options);
}
